import type { Database } from 'bun:sqlite';
import { readdir, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { Calibration } from '../core/calibrations.ts';
import { type Job, modelIds } from '../core/jobs.ts';
import type { Spool } from '../core/spools.ts';
import { PLATES } from '../orca/plates.ts';
import type { Db } from './database.ts';
import { calibrations, files, jobs, printers, spoolPrints, spools } from './schema.ts';

const oldPrinter = z.strictObject({
  name: z.string().min(1),
  host: z.string().regex(/^[\w.-]+$/),
  profile: z.string().min(1),
  plate: z.enum(PLATES),
});

/**
 * Takes over `printers.json`, which held the printers before they were in the database. The file gets
 * another name after that. Otherwise the printers would come back after the owner removed the last one.
 */
export async function importPrinters(db: Db, dataDir: string): Promise<void> {
  const file = join(dataDir, 'printers.json');
  if (!(await Bun.file(file).exists())) return;
  if (db.select().from(printers).limit(1).get()) {
    console.warn('printers.json is not read any more. Add printers in the web interface');
    return;
  }
  let old: z.infer<typeof oldPrinter>[];
  try {
    old = z.array(oldPrinter).parse(await Bun.file(file).json());
  } catch (error) {
    const reason = error instanceof z.ZodError ? z.prettifyError(error) : String(error);
    throw new Error(`printers.json in the data volume is not valid:\n${reason}`);
  }
  if (old.length) db.insert(printers).values(old).run();
  await rename(file, `${file}.imported`);
  console.log(`Moved ${old.length} printers into the database`);
}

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

/**
 * Puts the models that were uploaded before there was a library into it. Only once, because later a model
 * that is not there was deleted by the owner and only stays for a job.
 */
export async function importModels(db: Db, client: Database, dataDir: string): Promise<void> {
  const done = client.query<{ user_version: number }, []>('PRAGMA user_version').get();
  if (done?.user_version) return;
  const ofCalibrations = new Set(
    db
      .select()
      .from(jobs)
      .all()
      .filter(({ setup }) => setup)
      .flatMap(({ request }) => modelIds(request)),
  );
  const dir = join(dataDir, 'models');
  const found: (typeof files.$inferInsert)[] = [];
  for (const id of await readdir(dir).catch(() => [])) {
    const [name] = await readdir(join(dir, id)).catch(() => []);
    if (!name || ofCalibrations.has(id)) continue;
    const { size, mtime } = await stat(join(dir, id, name));
    const addedAt = mtime.toISOString();
    found.push({ id, name, kind: 'model', folderId: null, bytes: size, addedAt });
  }
  db.transaction((tx) => {
    for (const file of found) tx.insert(files).values(file).run();
    client.run('PRAGMA user_version = 1');
  });
  if (found.length) console.log(`Moved ${found.length} models into the library`);
}

async function records<T>(dir: string, name: string): Promise<T[]> {
  const ids = await readdir(dir).catch(() => []);
  const files = ids.sort().map((id) => Bun.file(join(dir, id, name)));
  const found = await Promise.all(
    files.map(async (file) => ((await file.exists()) ? [(await file.json()) as T] : [])),
  );
  return found.flat();
}
