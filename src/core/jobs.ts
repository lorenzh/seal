import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import { type Db, withoutNulls } from '../db/database.ts';
import { jobs } from '../db/schema.ts';
import { OrcaError } from '../orca/cli.ts';
import type { Plate } from '../orca/plates.ts';
import { BAMBU_VENDOR } from '../orca/system-profiles.ts';
import type { GitRepository } from './git.ts';
import { type JobSettings, jobSettings } from './job-settings.ts';
import type { Library } from './library.ts';
import type { Models } from './models.ts';
import {
  checkObjects,
  isPlain,
  type ObjectChoice,
  type PlateObject,
  plateName,
  plateObject,
} from './plate-objects.ts';
import type { Printers } from './printers.ts';
import type { ProfileChoice, Profiles } from './profiles.ts';
import { RequestError } from './request-error.ts';
import { type SliceResult, type SliceSetup, slice } from './slice.ts';

export type JobRequest = ProfileChoice &
  JobSettings & {
    /** The model, or the first one of several. */
    modelId: string;
    plate: Plate;
    /** Only when it is more than one model as it is. */
    objects?: PlateObject[];
  };

export type SliceChoice = ProfileChoice &
  JobSettings & {
    plate?: Plate;
    /** One model as it is. */
    modelId?: string;
    /** Or models to turn, scale, copy or print together. */
    objects?: ObjectChoice[];
  };

export type Job = {
  id: string;
  createdAt: string;
  modelName: string;
  request: JobRequest;
  /** The commit in the profile repository that this job slices with. */
  profileCommit: string;
  /** Only for a calibration print. */
  setup?: SliceSetup;
} & (
  | { status: 'queued' | 'running' }
  | { status: 'done'; finishedAt: string; result: Omit<SliceResult, 'gcodeFile'> }
  | { status: 'failed'; finishedAt: string; error: string }
);

/** Slicing jobs, run one after the other. Each has a directory with its G-code. */
export class Jobs {
  private readonly unfinished = new Map<string, Promise<void>>();
  private lastRun: Promise<void> = Promise.resolve();

  constructor(
    private readonly db: Db,
    private readonly dir: string,
    private readonly orcaHome: string,
    private readonly models: Models,
    private readonly library: Library,
    private readonly profiles: Profiles,
    private readonly repository: GitRepository,
    private readonly printers: Printers,
  ) {}

  /** Marks jobs as failed that were cut off when the server stopped. */
  async open(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const cutOff = this.db
      .select()
      .from(jobs)
      .where(inArray(jobs.status, ['queued', 'running']))
      .all();
    for (const row of cutOff) {
      this.fail(asJob(row), 'The server stopped before this job was finished');
    }
  }

  /** Without a plate, the job is for the one on the printer. */
  async start(choice: SliceChoice, setup?: SliceSetup): Promise<Job> {
    const plate = choice.plate ?? (await this.printers.plateFor(choice.printer));
    if (!plate) {
      throw new RequestError(
        `Name the build plate, no printer with "${choice.printer}" tells which one it has`,
      );
    }
    const objects = await this.objects(choice);
    const { printer, process, filament } = choice;
    const { settings, ...others } = jobSettings(choice);
    const profileCommit = await this.profiles.prepareSlice(choice);
    const request: JobRequest = {
      ...{ modelId: objects[0]?.modelId ?? '', printer, process, filament, plate },
      ...(!isPlain(objects) && { objects }),
      ...(settings && { settings: await this.profiles.checkSettings(process, settings) }),
      ...others,
    };
    const job: Job = {
      id: Bun.randomUUIDv7(),
      status: 'queued',
      createdAt: new Date().toISOString(),
      modelName: plateName(objects),
      request,
      profileCommit,
      ...(setup && { setup }),
    };
    this.store(job);

    const run = this.lastRun.then(() => this.run(job));
    this.lastRun = run.catch((error) => console.error(`Job ${job.id} was not recorded:`, error));
    this.unfinished.set(job.id, this.lastRun);
    this.lastRun.then(() => this.unfinished.delete(job.id));
    return job;
  }

  /** What to put on the plate, with everything that was left out. */
  private async objects({ modelId, objects }: SliceChoice): Promise<PlateObject[]> {
    if ((modelId === undefined) === (objects === undefined)) {
      throw new RequestError('Give either modelId or objects');
    }
    const choices = objects ?? [{ modelId: modelId ?? '' }];
    const checked = await Promise.all(
      choices.map(async (choice) =>
        plateObject(choice, await this.library.modelName(choice.modelId)),
      ),
    );
    checkObjects(checked);
    return checked;
  }

  /** The newest jobs first. */
  async list(limit = 100): Promise<Job[]> {
    return this.db.select().from(jobs).orderBy(desc(jobs.id)).limit(limit).all().map(asJob);
  }

  /** Finished jobs that were sliced before this time. */
  finishedBefore(time: string): Job[] {
    return this.db
      .select()
      .from(jobs)
      .where(and(lt(jobs.createdAt, time), inArray(jobs.status, ['done', 'failed'])))
      .all()
      .map(asJob);
  }

  ids(): string[] {
    return this.db
      .select({ id: jobs.id })
      .from(jobs)
      .all()
      .map(({ id }) => id);
  }

  /** Returns a job. Waits up to `waitMs` for an unfinished one. */
  async get(id: string, waitMs = 0): Promise<Job> {
    const unfinished = this.unfinished.get(id);
    if (unfinished && waitMs > 0) await Promise.race([unfinished, Bun.sleep(waitMs)]);
    const job = this.load(id);
    if (!job) throw new RequestError(`There is no job with the id "${id}"`);
    return job;
  }

  async gcodeFile(id: string): Promise<string> {
    const job = await this.get(id);
    if (job.status !== 'done')
      throw new RequestError(`Job "${id}" has no G-code, it is ${job.status}`);
    return join(this.dir, id, job.modelName.replace(/\.stl$/i, '.gcode'));
  }

  /** Deletes a job and its G-code. `Cleanup` knows what else belongs to it. */
  async remove(id: string): Promise<Job> {
    const job = await this.get(id);
    if (job.status === 'queued' || job.status === 'running') {
      throw new RequestError('This job is not finished yet. Wait for it first');
    }
    this.db.delete(jobs).where(eq(jobs.id, id)).run();
    await rm(join(this.dir, id), { recursive: true, force: true });
    return job;
  }

  /** All models that jobs were made from. They need them to show the part and to slice it again. */
  usedModels(): Set<string> {
    return new Set(
      this.db
        .select({ request: jobs.request })
        .from(jobs)
        .all()
        .flatMap(({ request }) => modelIds(request)),
    );
  }

  private async run(job: Job): Promise<void> {
    this.store({ ...job, status: 'running' });
    const profilesDir = await mkdtemp(join(tmpdir(), 'profiles-'));
    try {
      // The profiles may have changed since. The job uses the commit it records.
      await this.repository.export(job.profileCommit, profilesDir);
      const { modelId, objects, ...choice } = job.request;
      const modelFile = await this.models.file(modelId);
      const placed = objects?.map(async (object) => ({
        ...object,
        file: await this.models.file(object.modelId),
      }));
      const vendors = await this.profiles.vendors(choice);
      const { vendor } = await this.profiles.machine(choice.printer);
      const { gcodeFile: _, ...result } = await slice(
        {
          ...{ ...choice, modelFile, name: job.modelName, setup: job.setup },
          forBambu: vendor === BAMBU_VENDOR,
          ...(placed && { objects: await Promise.all(placed) }),
        },
        { orcaHome: this.orcaHome, profilesDir, outputDir: join(this.dir, job.id), vendors },
      );
      this.store({ ...job, status: 'done', finishedAt: new Date().toISOString(), result });
    } catch (error) {
      const expected = error instanceof RequestError || error instanceof OrcaError;
      if (!expected) console.error(`Job ${job.id} failed:`, error);
      this.fail(job, expected ? error.message : 'The server failed. See its log');
    } finally {
      await rm(profilesDir, { recursive: true, force: true });
    }
  }

  private fail(job: Job, error: string): void {
    this.store({ ...job, status: 'failed', finishedAt: new Date().toISOString(), error });
  }

  private load(id: string): Job | undefined {
    const row = this.db.select().from(jobs).where(eq(jobs.id, id)).get();
    return row && asJob(row);
  }

  private store(job: Job): void {
    this.db.insert(jobs).values(job).onConflictDoUpdate({ target: jobs.id, set: job }).run();
  }
}

export function modelIds({ modelId, objects = [] }: JobRequest): string[] {
  return [...new Set([modelId, ...objects.map((object) => object.modelId)])];
}

/** The columns are wider than the type: the status decides which of them are filled. */
function asJob(row: typeof jobs.$inferSelect): Job {
  return withoutNulls(row) as Job;
}
