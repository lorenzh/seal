import { Database } from 'bun:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type BunSQLiteDatabase, drizzle } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import { importFiles, importModels, importPrinters } from './import-files.ts';
import * as schema from './schema.ts';

export type Db = BunSQLiteDatabase<typeof schema>;

/** Opens the database in the data volume and brings it up to date. */
export async function openDatabase(dataDir: string): Promise<Db> {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'slicer.db');
  const client = new Database(file, { create: true, strict: true });
  // It holds the login too.
  chmodSync(file, 0o600);
  // Readers do not wait for a writer, and `access-cli.ts` can write while the server runs.
  client.run('PRAGMA journal_mode = WAL');
  client.run('PRAGMA busy_timeout = 5000');
  client.run('PRAGMA foreign_keys = ON');
  const db = drizzle({ client, schema });
  migrate(db, { migrationsFolder: join(import.meta.dir, 'migrations') });
  await importFiles(db, dataDir);
  await importPrinters(db, dataDir);
  await importModels(db, client, dataDir);
  return db;
}

type WithoutNulls<T> = { [K in keyof T]: Exclude<T[K], null> };

/** Leaves out what is empty. The API and the tools do not show missing values as null. */
export function withoutNulls<T extends object>(row: T): WithoutNulls<T> {
  return Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== null),
  ) as WithoutNulls<T>;
}
