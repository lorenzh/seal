import { join } from 'node:path';
import { type Db, openDatabase } from '../db/database.ts';
import { SystemProfiles } from '../orca/system-profiles.ts';
import { type Access, openPrinter } from '../printer/connections.ts';
import type { Printer } from '../printer/printer.ts';
import { Audit } from './audit.ts';
import { Calibrations } from './calibrations.ts';
import { Cameras } from './cameras.ts';
import { Cleanup } from './cleanup.ts';
import { ControlRequests } from './control-requests.ts';
import { Diagnostics } from './diagnostics.ts';
import { GitRepository } from './git.ts';
import { Guard } from './guard.ts';
import { Heating } from './heating.ts';
import { Inspections } from './inspections.ts';
import { Jobs } from './jobs.ts';
import { Documents, Library } from './library.ts';
import { Models } from './models.ts';
import { PrintRequests } from './print-requests.ts';
import { PrintWatch } from './print-watch.ts';
import { Printers } from './printers.ts';
import { Prints } from './prints.ts';
import { Profiles } from './profiles.ts';
import { Settings } from './settings.ts';
import { Spools } from './spools.ts';

/** Everything the server can do. MCP and HTTP only translate requests into calls to this. */
export type Core = {
  db: Db;
  audit: Audit;
  models: Models;
  library: Library;
  profiles: Profiles;
  jobs: Jobs;
  printers: Printers;
  cameras: Cameras;
  spools: Spools;
  prints: Prints;
  printRequests: PrintRequests;
  controlRequests: ControlRequests;
  printWatch: PrintWatch;
  guard: Guard;
  heating: Heating;
  inspections: Inspections;
  settings: Settings;
  diagnostics: Diagnostics;
  calibrations: Calibrations;
  cleanup: Cleanup;
};

export async function openCore(
  orcaHome: string,
  dataDir: string,
  open: (access: Access) => Printer = openPrinter,
  judge?: ConstructorParameters<typeof Inspections>[5],
): Promise<Core> {
  const versionFile = Bun.file(join(orcaHome, 'version'));
  const orcaVersion = (await versionFile.exists()) ? (await versionFile.text()).trim() : 'unknown';
  const system = await SystemProfiles.load(join(orcaHome, 'system-profiles.json'));
  const db = await openDatabase(dataDir);
  const audit = new Audit(db);
  const repository = new GitRepository(join(dataDir, 'profiles'));
  await repository.open();

  const models = new Models(join(dataDir, 'models'));
  const documents = new Documents(join(dataDir, 'documents'));
  const library = new Library(db, models, documents, audit);
  const profiles = new Profiles(orcaHome, repository, system, audit);
  const cameras = new Cameras(db, audit);
  const printers = new Printers(db, profiles, open, audit, cameras);
  const spools = new Spools(db, profiles, audit);
  const jobs = new Jobs(
    db,
    join(dataDir, 'jobs'),
    orcaHome,
    models,
    library,
    profiles,
    repository,
    printers,
  );
  await jobs.open();
  const settings = new Settings(db, audit);
  const guard = new Guard(db, printers, audit);
  const inspections = new Inspections(
    db,
    join(dataDir, 'inspections'),
    printers,
    settings,
    guard,
    judge,
  );
  const prints = new Prints(jobs, printers, profiles, spools, audit, guard);
  const printRequests = new PrintRequests(prints, audit);
  const heating = new Heating(db, printers, prints, audit);
  const controlRequests = new ControlRequests(printers, prints, heating, audit);
  const printWatch = new PrintWatch(db, printers);
  const calibrations = new Calibrations(
    db,
    join(dataDir, 'calibrations'),
    join(orcaHome, 'calibration'),
    models,
    jobs,
    printers,
    profiles,
  );
  const cleanup = new Cleanup(
    {
      ...{ jobs, models, documents, library, calibrations, spools, profiles, printers },
      ...{ printRequests, inspections, settings },
    },
    audit,
  );
  return {
    db,
    audit,
    models,
    library,
    profiles,
    jobs,
    printers,
    cameras,
    spools,
    prints,
    printRequests,
    controlRequests,
    printWatch,
    guard,
    heating,
    inspections,
    settings,
    diagnostics: new Diagnostics(db, dataDir, orcaVersion),
    calibrations,
    cleanup,
  };
}
