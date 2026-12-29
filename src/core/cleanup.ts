import { requireOwner } from './actor.ts';
import type { Audit } from './audit.ts';
import type { Calibrations } from './calibrations.ts';
import { type Jobs, modelIds } from './jobs.ts';
import type { Documents, Library, LibraryFile } from './library.ts';
import type { Models } from './models.ts';
import type { PrintRequests } from './print-requests.ts';
import type { Printers } from './printers.ts';
import type { Profiles } from './profiles.ts';
import { RequestError } from './request-error.ts';
import type { Spools } from './spools.ts';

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
};

/** Deletes what the owner does not need any more, unless something else still needs it. */
export class Cleanup {
  constructor(
    private readonly parts: Parts,
    private readonly audit: Audit,
  ) {}

  /**
   * Deletes a job with its G-code. Its models stay in the library. Only one that is not there goes too, when
   * no other job uses it. A calibration is nothing without its job, so it goes too. The value it found stays
   * in the profile.
   */
  async removeJob(id: string): Promise<void> {
    requireOwner();
    const { jobs, calibrations } = this.parts;
    this.checkNotAsked((asked) => asked.jobId === id);
    const job = await jobs.remove(id);
    this.audit.add('job-removed', job.modelName);
    await calibrations.removeOfJob(id);
    await this.removeModels(modelIds(job.request));
  }

  /** Deletes a model or a document. Jobs that were made from the model stay, and so does their copy of it. */
  async removeFile(id: string): Promise<void> {
    requireOwner();
    const file = this.parts.library.remove(id);
    this.audit.add('file-removed', file.name);
    await this.removeContent([file]);
  }

  /** Deletes a project or folder with everything in it. */
  async removeFolder(id: string): Promise<void> {
    requireOwner();
    const { path, files } = this.parts.library.removeFolder(id);
    this.audit.add('folder-removed', path);
    for (const { name } of files) this.audit.add('file-removed', name);
    await this.removeContent(files);
  }

  async removeSpool(id: string): Promise<void> {
    requireOwner();
    this.checkNotAsked((asked) => asked.spoolId === id);
    const { name } = await this.parts.spools.remove(id);
    this.audit.add('spool-removed', name);
  }

  /** Deletes a user profile. Its history stays in the Git repository, and old jobs still know their settings. */
  async removeProfile(kind: 'machine' | 'process' | 'filament', name: string): Promise<void> {
    requireOwner();
    const { spools, printers, calibrations, profiles } = this.parts;
    if (kind === 'filament') {
      const spool = (await spools.list()).find((entry) => entry.filamentProfile === name);
      if (spool) throw new RequestError(`The spool "${spool.name}" uses this profile`);
      if ((await calibrations.list(name)).length > 0) {
        throw new RequestError('This profile has calibrations. Delete their jobs first');
      }
    }
    const printer = kind === 'machine' && printers.withProfile(name);
    if (printer) throw new RequestError(`The printer "${printer}" uses this profile`);
    await profiles.remove(kind, name);
    this.audit.add('profile-removed', name);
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

  private checkNotAsked(uses: Parameters<PrintRequests['isOpen']>[0]): void {
    if (this.parts.printRequests.isOpen(uses)) {
      throw new RequestError('An agent asks for a print with this. Answer that first');
    }
  }
}
