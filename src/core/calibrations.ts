import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type CalibrationTest,
  HOW_TO_READ,
  onScale,
  planTest,
  resultSettings,
  type Scale,
} from './calibration-tests.ts';
import type { Jobs } from './jobs.ts';
import { writeJson } from './json-file.ts';
import type { Models } from './models.ts';
import type { Printers } from './printers.ts';
import type { Profiles } from './profiles.ts';
import { RequestError } from './request-error.ts';

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PHOTO = /^[0-9a-f-]{36}\.jpg$/;
const PHOTO_BYTES = 8 * 1024 * 1024;
const PHOTO_LIMIT = 6;

export type CalibrationRequest = {
  filament: string;
  test: CalibrationTest;
  /** Name from printers.json. */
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
    await this.store(calibration);
    return calibration;
  }

  /** The newest first. */
  async list(filament?: string): Promise<Calibration[]> {
    await mkdir(this.dir, { recursive: true });
    const ids = (await readdir(this.dir)).filter((id) => ID.test(id)).sort();
    const all = await Promise.all(ids.reverse().map((id) => this.load(id)));
    return all.filter(
      (entry) => entry !== undefined && (!filament || entry.filament === filament),
    ) as Calibration[];
  }

  async get(id: string): Promise<Calibration> {
    const calibration = await this.load(id);
    if (!calibration) throw new RequestError(`There is no calibration with the id "${id}"`);
    return calibration;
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
      await this.store(changed);
      return changed;
    });
    this.lastTask = result.catch(() => undefined);
    return result;
  }

  private async load(id: string): Promise<Calibration | undefined> {
    const file = Bun.file(join(this.dir, id, 'calibration.json'));
    return ID.test(id) && (await file.exists()) ? file.json() : undefined;
  }

  private store(calibration: Calibration): Promise<void> {
    return writeJson(join(this.dir, calibration.id, 'calibration.json'), calibration);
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
