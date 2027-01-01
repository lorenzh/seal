import { actAs, currentActor } from './actor.ts';
import type { Audit } from './audit.ts';
import type { Calibration, Calibrations } from './calibrations.ts';
import { SEAL } from './guard.ts';
import type { Inspections } from './inspections.ts';
import { type Jobs, modelIds } from './jobs.ts';
import type { Documents, Library, LibraryFile } from './library.ts';
import type { Models } from './models.ts';
import type { PrintRequests } from './print-requests.ts';
import type { Printers } from './printers.ts';
import { isFileOf } from './prints.ts';
import type { Profiles } from './profiles.ts';
import { RequestError } from './request-error.ts';
import type { Settings } from './settings.ts';
import type { Spools } from './spools.ts';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

type Parts = {
  jobs: Jobs;
  models: Models;
  documents: Documents;
  library: Library;
  calibrations: Calibrations;
  spools: Spools;
  profiles: Profiles;
  printers: Printers;
  printRequests: PrintRequests;
  inspections: Inspections;
  settings: Settings;
};

/**
 * Deletes what the owner does not need any more, unless something else still needs it. An agent may do that too,
 * with the tools that the owner turned on.
 */
export class Cleanup {
  constructor(
    private readonly parts: Parts,
    private readonly audit: Audit,
  ) {}

  /**
   * Deletes a job with its G-code and the checks of its prints. Its models stay in the library. Only one
   * that is not there goes too, when no other job uses it. A calibration is nothing without its job, so it
   * goes too. The value it found stays in the profile.
   */
  async removeJob(id: string): Promise<void> {
    this.parts.settings.requireTool('delete_job');
    this.checkNotAsked((asked) => asked.jobId === id);
    if (currentActor() !== 'owner') await this.checkNotPrinting(id);
    await this.discard(id);
  }

  /** Tidies up now, and then every hour. */
  start(): void {
    const next = async () => {
      await this.removeOld().catch((error) => console.error('Deleting old jobs failed:', error));
      setTimeout(next, HOUR_MS).unref();
    };
    next();
  }

  /**
   * Deletes the jobs that nobody used for as long as the owner chose, and old checks that belong to no job.
   * Slicing, printing and a check of a print count as use. Calibrations stay, because they are the record of
   * a profile, and so does what an agent asks for.
   */
  async removeOld(): Promise<void> {
    const { jobs, spools, inspections, settings, printRequests } = this.parts;
    const { afterDays } = settings.get().cleanup;
    if (!afterDays) return;
    const oldest = new Date(Date.now() - afterDays * DAY_MS).toISOString();
    const printed = spools.lastPrints();
    // Also a print that someone started at the printer itself.
    const checked = inspections.prints().filter(({ lastAt }) => lastAt >= oldest);
    for (const { id, setup } of jobs.finishedBefore(oldest)) {
      const used =
        (printed.get(id) ?? '') >= oldest || checked.some(({ file }) => isFileOf(file, id));
      if (setup || used || printRequests.isOpen((asked) => asked.jobId === id)) continue;
      await actAs(SEAL, () => this.discard(id));
    }
    const left = jobs.ids();
    await inspections.remove(
      ({ file, at }) => at < oldest && !left.some((id) => isFileOf(file, id)),
    );
  }

  private async discard(id: string): Promise<void> {
    const { jobs, calibrations, inspections } = this.parts;
    const job = await jobs.remove(id);
    this.audit.add('job-removed', job.modelName);
    await calibrations.removeOfJob(id);
    await inspections.remove(({ file }) => isFileOf(file, id));
    await this.removeModels(modelIds(job.request));
  }

  /** Deletes a model or a document. Jobs that were made from the model stay, and so does their copy of it. */
  async removeFile(id: string): Promise<void> {
    this.parts.settings.requireTool('delete_file');
    const file = this.parts.library.remove(id);
    this.audit.add('file-removed', file.name);
    await this.removeContent([file]);
  }

  /** Deletes a project or folder with everything in it. */
  async removeFolder(id: string): Promise<void> {
    this.parts.settings.requireTool('delete_folder');
    const { path, files } = this.parts.library.removeFolder(id);
    this.audit.add('folder-removed', path);
    for (const { name } of files) this.audit.add('file-removed', name);
    await this.removeContent(files);
  }

  async removeSpool(id: string): Promise<void> {
    this.parts.settings.requireTool('delete_spool');
    this.checkNotAsked((asked) => asked.spoolId === id);
    const { name } = await this.parts.spools.remove(id);
    this.audit.add('spool-removed', name);
  }

  /** Deletes a user profile. Its history stays in the Git repository, and old jobs still know their settings. */
  async removeProfile(kind: 'machine' | 'process' | 'filament', name: string): Promise<void> {
    this.parts.settings.requireTool('delete_profile');
    const { spools, printers, calibrations, profiles, jobs } = this.parts;
    // A backup brings calibrations back, but not their jobs. Nothing else could delete these.
    const left: string[] = [];
    if (kind === 'filament') {
      const spool = (await spools.list()).find((entry) => entry.filamentProfile === name);
      if (spool) throw new RequestError(`The spool "${spool.name}" uses this profile`);
      const ofJobs = (await calibrations.list(name)).map(({ jobId }) => jobId);
      const known = new Set(jobs.ids());
      if (ofJobs.some((id) => known.has(id))) {
        throw new RequestError('This profile has calibrations. Delete their jobs first');
      }
      left.push(...ofJobs);
    }
    const printer = kind === 'machine' && printers.withProfile(name);
    if (printer) throw new RequestError(`The printer "${printer}" uses this profile`);
    await profiles.remove(kind, name);
    for (const jobId of left) await calibrations.removeOfJob(jobId);
    this.audit.add('profile-removed', name);
  }

  async removeCalibrationPhoto(id: string, name: string): Promise<Calibration> {
    this.parts.settings.requireTool('delete_calibration_photo');
    const calibration = await this.parts.calibrations.removePhoto(id, name);
    this.audit.add('photo-removed', `${calibration.test} of ${calibration.filament}`);
    return calibration;
  }

  private async removeContent(files: LibraryFile[]): Promise<void> {
    const of = (kind: LibraryFile['kind']) =>
      files.filter((file) => file.kind === kind).map(({ id }) => id);
    for (const id of of('document')) await this.parts.documents.remove(id);
    await this.removeModels(of('model'));
  }

  /** Only those that nothing needs any more, neither the library nor a job. */
  private async removeModels(ids: string[]): Promise<void> {
    const { jobs, library, models } = this.parts;
    const used = jobs.usedModels();
    for (const id of ids) {
      if (!used.has(id) && !library.has(id)) await models.remove(id);
    }
  }

  /** The owner sees what prints, an agent may not know. A printer that is off prints nothing. */
  private async checkNotPrinting(id: string): Promise<void> {
    const printing = (await this.parts.printers.list()).find(
      (printer) => printer.online && !printer.status.ready && isFileOf(printer.status.file, id),
    );
    if (printing) throw new RequestError(`${printing.name} prints this job right now`);
  }

  private checkNotAsked(uses: Parameters<PrintRequests['isOpen']>[0]): void {
    if (this.parts.printRequests.isOpen(uses)) {
      throw new RequestError('An agent asks for a print with this. Answer that first');
    }
  }
}
