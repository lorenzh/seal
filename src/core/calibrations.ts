import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { desc, eq } from 'drizzle-orm';
import { type Db, withoutNulls } from '../db/database.ts';
import { calibrations } from '../db/schema.ts';
import {
  type CalibrationTest,
  HOW_TO_READ,
  onScale,
  planTest,
  resultSettings,
  type Scale,
} from './calibration-tests.ts';
import type { Jobs } from './jobs.ts';
import type { Models } from './models.ts';
import type { Printers } from './printers.ts';
import type { Profiles } from './profiles.ts';
import { RequestError } from './request-error.ts';

const PHOTO = /^[0-9a-f-]{36}\.jpg$/;
const PHOTO_BYTES = 8 * 1024 * 1024;
const PHOTO_LIMIT = 6;

export type CalibrationRequest = {
  filament: string;
  test: CalibrationTest;
  /** The name of the printer at that time. */
  printer: string;
  process: string;
};

export type Calibration = CalibrationRequest & {
  id: string;
  createdAt: string;
  jobId: string;
  /** The value in the profile when the test was made. */
  before: number;
  scale: Scale;
  howToRead: string;
  /** File names, the oldest first. */
  photos: string[];
  /** What somebody read from the photos. It changes nothing until it is accepted. */
  suggestion?: { value: number; reason: string; at: string };
  /** What was saved, and the profile commit that holds it. */
  result?: { value: number; revision: string | null; at: string };
};

/** Test prints for a filament profile, from the print to the value in the profile. */
export class Calibrations {
  private lastTask: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly db: Db,
    /** Holds the photos, in one directory per calibration. */
    private readonly dir: string,
    private readonly testModels: string,
    private readonly models: Models,
    private readonly jobs: Jobs,
    private readonly printers: Printers,
    private readonly profiles: Profiles,
  ) {}

  /** Slices the test print. Printing it is a job like any other and needs the user's yes. */
  async start(request: CalibrationRequest): Promise<Calibration> {
    const { filament, test, process } = request;
    const printer = await this.printers.get(request.printer);
    const [profile, machine] = [
      await this.profiles.get('filament', filament),
      await this.profiles.get('machine', printer.profile),
    ];
    if (profile.source !== 'user') {
      throw new RequestError(
        `"${filament}" comes with Orca and cannot hold a result. Create a profile that inherits it first`,
      );
    }
    const plan = await planTest(test, this.testModels, machine.settings, profile.settings);

    const title = `${test[0]?.toUpperCase()}${test.slice(1)}`.replace('_', ' ');
    const name = `${title} ${filament.split(' @')[0]}.stl`;
    const model = await this.models.add(name, plan.model.write());
    const choice = { modelId: model.id, printer: printer.profile, process, filament };
    const job = await this.jobs.start({ ...choice, plate: printer.plate }, plan.setup);
    const calibration: Calibration = {
      id: Bun.randomUUIDv7(),
      ...{ filament, test, printer: printer.name, process },
      createdAt: new Date().toISOString(),
      jobId: job.id,
      ...{ before: plan.before, scale: plan.scale, howToRead: HOW_TO_READ[test], photos: [] },
    };
    this.store(calibration);
    return calibration;
  }

  /** The newest first. */
  async list(filament?: string): Promise<Calibration[]> {
    return this.db
      .select()
      .from(calibrations)
      .where(filament ? eq(calibrations.filament, filament) : undefined)
      .orderBy(desc(calibrations.id))
      .all()
      .map(withoutNulls);
  }

  async get(id: string): Promise<Calibration> {
    const row = this.db.select().from(calibrations).where(eq(calibrations.id, id)).get();
    if (!row) throw new RequestError(`There is no calibration with the id "${id}"`);
    return withoutNulls(row);
  }

  /** Deletes the calibration that a job was made for, with its photos. Most jobs have none. */
  async removeOfJob(jobId: string): Promise<void> {
    const removed = this.db
      .delete(calibrations)
      .where(eq(calibrations.jobId, jobId))
      .returning({ id: calibrations.id })
      .all();
    for (const { id } of removed) await rm(join(this.dir, id), { recursive: true, force: true });
  }

  async addPhoto(id: string, photo: Uint8Array<ArrayBuffer>): Promise<Calibration> {
    const isJpeg = photo[0] === 0xff && photo[1] === 0xd8 && photo[2] === 0xff;
    if (!isJpeg) throw new RequestError('Send the photo as JPEG');
    if (photo.byteLength > PHOTO_BYTES) throw new RequestError('The photo is larger than 8 MB');
    return this.change(id, async (calibration) => {
      if (calibration.photos.length >= PHOTO_LIMIT) {
        throw new RequestError(`${PHOTO_LIMIT} photos are enough. Remove one first`);
      }
      const name = `${crypto.randomUUID()}.jpg`;
      await Bun.write(join(this.dir, id, name), photo);
      // The suggestion was made without this photo.
      return { ...calibration, photos: [...calibration.photos, name], suggestion: undefined };
    });
  }

  /** `Cleanup` decides who may do that. */
  removePhoto(id: string, name: string): Promise<Calibration> {
    return this.change(id, async (calibration) => {
      await rm(await this.photoFile(id, name));
      const photos = calibration.photos.filter((photo) => photo !== name);
      return { ...calibration, photos, suggestion: undefined };
    });
  }

  async photoFile(id: string, name: string): Promise<string> {
    const { photos } = await this.get(id);
    if (!PHOTO.test(name) || !photos.includes(name)) {
      throw new RequestError(`There is no photo "${name}"`);
    }
    return join(this.dir, id, name);
  }

  suggest(id: string, value: number, reason: string): Promise<Calibration> {
    if (reason.trim() === '') throw new RequestError('Say what the photo shows');
    return this.change(id, async (calibration) => {
      checkValue(calibration, value);
      const at = new Date().toISOString();
      return { ...calibration, suggestion: { value, reason: reason.trim(), at } };
    });
  }

  /** For agents: only a value with a reason from the photos gets into the profile. */
  async acceptSuggestion(id: string): Promise<Calibration> {
    const { suggestion } = await this.get(id);
    if (!suggestion) throw new RequestError('Call suggest_calibration first');
    return this.accept(id, suggestion.value);
  }

  /** Writes the value into the filament profile. */
  accept(id: string, value: number): Promise<Calibration> {
    return this.change(id, async (calibration) => {
      checkValue(calibration, value);
      const { filament, test, suggestion } = calibration;
      const profile = await this.profiles.get('filament', filament);
      const settings = resultSettings(test, value, profile.settings);
      const known = Object.entries(settings).every(([key, setting]) =>
        Bun.deepEquals(profile.settings[key], setting),
      );
      const why = suggestion?.value === value ? `. ${suggestion.reason}` : '';
      const saved = known
        ? profile
        : await this.profiles.save({
            ...{ kind: 'filament', name: filament, settings, revision: profile.revision },
            reason: `Calibrate ${test.replace('_', ' ')}: ${value}${why}`,
          });
      const at = new Date().toISOString();
      return { ...calibration, result: { value, revision: saved.revision, at } };
    });
  }

  private change(
    id: string,
    edit: (calibration: Calibration) => Promise<Calibration>,
  ): Promise<Calibration> {
    const result = this.lastTask.then(async () => {
      const changed = await edit(await this.get(id));
      this.store(changed);
      return changed;
    });
    this.lastTask = result.catch(() => undefined);
    return result;
  }

  private store({ suggestion, ...calibration }: Calibration): void {
    // A missing suggestion has to overwrite the old one.
    const row = { ...calibration, suggestion: suggestion ?? null };
    this.db
      .insert(calibrations)
      .values(row)
      .onConflictDoUpdate({ target: calibrations.id, set: row })
      .run();
  }
}

function checkValue({ scale }: Calibration, value: number): void {
  if (onScale(scale, value)) return;
  throw new RequestError(
    scale.kind === 'samples'
      ? `This print shows ${scale.samples.map((sample) => sample.value).join(', ')}, not ${value}`
      : `This print goes from ${scale.start} to ${scale.start + scale.perMillimeter * scale.millimeters}, not to ${value}`,
  );
}
