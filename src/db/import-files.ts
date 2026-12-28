import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Calibration } from '../core/calibrations.ts';
import type { Job } from '../core/jobs.ts';
import type { Spool } from '../core/spools.ts';
import type { Db } from './database.ts';
import { calibrations, jobs, spoolPrints, spools } from './schema.ts';

/**
 * Takes over the JSON files that held spools, jobs and calibrations before there was a database. Only
 * into an empty one, all or nothing. The files stay where they are, but nothing reads them again.
 */
export async function importFiles(db: Db, dataDir: string): Promise<void> {
  const empty = [spools, jobs, calibrations].every(
    (table) => !db.select().from(table).limit(1).get(),
  );
  if (!empty) return;
  const spoolFile = Bun.file(join(dataDir, 'spools.json'));
  const oldSpools: Spool[] = (await spoolFile.exists()) ? await spoolFile.json() : [];
  const oldJobs = await records<Job>(join(dataDir, 'jobs'), 'job.json');
  const oldCalibrations = await records<Calibration>(
    join(dataDir, 'calibrations'),
    'calibration.json',
  );
  if (!oldSpools.length && !oldJobs.length && !oldCalibrations.length) return;

  db.transaction((tx) => {
    for (const { prints, ...spool } of oldSpools) {
      tx.insert(spools).values(spool).run();
      for (const print of prints) {
        tx.insert(spoolPrints)
          .values({ ...print, spoolId: spool.id })
          .run();
      }
    }
    for (const job of oldJobs) tx.insert(jobs).values(job).run();
    for (const calibration of oldCalibrations) tx.insert(calibrations).values(calibration).run();
  });
  console.log(
    `Moved ${oldSpools.length} spools, ${oldJobs.length} jobs and ${oldCalibrations.length} calibrations into the database`,
  );
}

async function records<T>(dir: string, name: string): Promise<T[]> {
  const ids = await readdir(dir).catch(() => []);
  const files = ids.sort().map((id) => Bun.file(join(dir, id, name)));
  const found = await Promise.all(
    files.map(async (file) => ((await file.exists()) ? [(await file.json()) as T] : [])),
  );
  return found.flat();
}
