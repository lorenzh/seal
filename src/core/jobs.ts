import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { OrcaError } from '../orca/cli.ts';
import type { Plate } from '../orca/plates.ts';
import type { GitRepository } from './git.ts';
import { writeJson } from './json-file.ts';
import type { Models } from './models.ts';
import type { Printers } from './printers.ts';
import type { ProfileChoice, Profiles } from './profiles.ts';
import { RequestError } from './request-error.ts';
import { type SliceResult, type SliceSetup, slice } from './slice.ts';

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export type JobRequest = ProfileChoice & { modelId: string; plate: Plate };

export type SliceChoice = Omit<JobRequest, 'plate'> & { plate?: Plate };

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

/** Slicing jobs, run one after the other. Each has a directory with its record and G-code. */
export class Jobs {
  private readonly unfinished = new Map<string, Promise<void>>();
  private lastRun: Promise<void> = Promise.resolve();

  constructor(
    private readonly dir: string,
    private readonly orcaHome: string,
    private readonly models: Models,
    private readonly profiles: Profiles,
    private readonly repository: GitRepository,
    private readonly printers: Printers,
  ) {}

  /** Marks jobs as failed that were cut off when the server stopped. */
  async open(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    for (const id of await readdir(this.dir)) {
      const job = await this.load(id);
      if (job?.status === 'queued' || job?.status === 'running') {
        await this.fail(job, 'The server stopped before this job was finished');
      }
    }
  }

  /** Without a plate, the job is for the one on the printer. */
  async start({ plate: chosenPlate, ...choice }: SliceChoice, setup?: SliceSetup): Promise<Job> {
    const plate = chosenPlate ?? (await this.printers.plateFor(choice.printer));
    if (!plate) {
      throw new RequestError(`Name the build plate, "${choice.printer}" has none in printers.json`);
    }
    const request: JobRequest = { ...choice, plate };
    const modelFile = await this.models.file(request.modelId);
    const job: Job = {
      id: Bun.randomUUIDv7(),
      status: 'queued',
      createdAt: new Date().toISOString(),
      modelName: basename(modelFile),
      request,
      profileCommit: await this.profiles.prepareSlice(request),
      ...(setup && { setup }),
    };
    await this.store(job);

    const run = this.lastRun.then(() => this.run(job, modelFile));
    this.lastRun = run.catch((error) => console.error(`Job ${job.id} was not recorded:`, error));
    this.unfinished.set(job.id, this.lastRun);
    this.lastRun.then(() => this.unfinished.delete(job.id));
    return job;
  }

  /** The newest jobs first. */
  async list(limit = 100): Promise<Job[]> {
    // The ids start with the time.
    const ids = (await readdir(this.dir)).filter((id) => ID.test(id)).sort();
    const jobs = await Promise.all(
      ids
        .reverse()
        .slice(0, limit)
        .map((id) => this.load(id)),
    );
    return jobs.filter((job) => job !== undefined);
  }

  /** Returns a job. Waits up to `waitMs` for an unfinished one. */
  async get(id: string, waitMs = 0): Promise<Job> {
    const unfinished = this.unfinished.get(id);
    if (unfinished && waitMs > 0) await Promise.race([unfinished, Bun.sleep(waitMs)]);
    const job = await this.load(id);
    if (!job) throw new RequestError(`There is no job with the id "${id}"`);
    return job;
  }

  async gcodeFile(id: string): Promise<string> {
    const job = await this.get(id);
    if (job.status !== 'done')
      throw new RequestError(`Job "${id}" has no G-code, it is ${job.status}`);
    return join(this.dir, id, job.modelName.replace(/\.stl$/i, '.gcode'));
  }

  private async run(job: Job, modelFile: string): Promise<void> {
    await this.store({ ...job, status: 'running' });
    const profilesDir = await mkdtemp(join(tmpdir(), 'profiles-'));
    try {
      // The profiles may have changed since. The job uses the commit it records.
      await this.repository.export(job.profileCommit, profilesDir);
      const { gcodeFile: _, ...result } = await slice(
        { ...job.request, modelFile, setup: job.setup },
        { orcaHome: this.orcaHome, profilesDir, outputDir: join(this.dir, job.id) },
      );
      await this.store({ ...job, status: 'done', finishedAt: new Date().toISOString(), result });
    } catch (error) {
      const expected = error instanceof RequestError || error instanceof OrcaError;
      if (!expected) console.error(`Job ${job.id} failed:`, error);
      await this.fail(job, expected ? error.message : 'The server failed. See its log');
    } finally {
      await rm(profilesDir, { recursive: true, force: true });
    }
  }

  private fail(job: Job, error: string): Promise<void> {
    return this.store({ ...job, status: 'failed', finishedAt: new Date().toISOString(), error });
  }

  private async load(id: string): Promise<Job | undefined> {
    const file = Bun.file(join(this.dir, id, 'job.json'));
    return ID.test(id) && (await file.exists()) ? file.json() : undefined;
  }

  private store(job: Job): Promise<void> {
    return writeJson(join(this.dir, job.id, 'job.json'), job);
  }
}
