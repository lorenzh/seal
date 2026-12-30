import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';
import { RequestError } from '../core/request-error.ts';
import type { StoredSettings } from '../core/settings.ts';
import { areaBelow } from '../vision/area.ts';
import type { Db } from './database.ts';
import {
  calibrations,
  cameras,
  files,
  folders,
  printers,
  settings,
  spoolPrints,
  spools,
} from './schema.ts';

/**
 * What a backup outside of the house may hold, in the order in which it can come back. Everything else stays:
 * the login, agents, devices and the activity are private, jobs can be sliced again, and checks show the room.
 */
const TABLES = { folders, files, spools, spoolPrints, calibrations, cameras, printers, settings };
type Name = keyof typeof TABLES;

type Row = Record<string, unknown>;

/** Brings what an older Seal wrote into the shape of today. What is odd stays, and is refused after that. */
function upgrade(content: unknown): unknown {
  // From before there were cameras.
  const tables: Record<string, Row[]> = { cameras: [], ...(content as object) };
  if (!Object.values(tables).every(Array.isArray)) return tables;
  // From when the monitoring only cut off the top: for each camera, and for all printers at once.
  const areaOf = (row: Row, cut = row?.cutPercent) =>
    typeof cut === 'number' && !row.area ? { ...row, area: areaBelow(cut) } : row;
  const monitoring = tables.settings?.find((row) => row?.name === 'monitoring');
  const { cutPercent, ...value } = (monitoring?.value ?? {}) as Row;
  return {
    ...tables,
    cameras: (tables.cameras ?? []).map((row) => areaOf(row)),
    ...(tables.printers && { printers: tables.printers.map((row) => areaOf(row, cutPercent)) }),
    ...(tables.settings && {
      settings: tables.settings.map((row) => (row === monitoring ? { ...row, value } : row)),
    }),
  };
}

const backup = z.strictObject({
  version: z.literal(1),
  tables: z.preprocess(
    upgrade,
    z.record(
      z.enum(Object.keys(TABLES) as [Name, ...Name[]]),
      z.array(z.record(z.string(), z.unknown())),
    ),
  ),
});

/**
 * Without secrets: the passwords of printers, the addresses of cameras and the API key of the monitoring have to
 * be entered again.
 */
export function exportBackup(db: Db): z.infer<typeof backup> {
  const rows = (table: SQLiteTable) => db.select().from(table).all();
  return {
    version: 1,
    tables: {
      folders: rows(folders),
      files: rows(files),
      spools: rows(spools),
      spoolPrints: rows(spoolPrints),
      // The photos show the room and are not in the backup.
      calibrations: rows(calibrations).map((row) => ({ ...row, photos: [] })),
      cameras: rows(cameras).map((row) => ({ ...row, url: '' })),
      printers: rows(printers).map((row) => ({ ...row, secret: null })),
      settings: rows(settings).map((row) => {
        if (row.name !== 'monitoring') return row;
        const value = row.value as StoredSettings['monitoring'];
        return { ...row, value: { ...value, on: false, key: '' } };
      }),
    },
  };
}

/** Only into a new database, all or nothing, so that it never overwrites anything. */
export function restoreBackup(db: Db, content: unknown): Record<string, number> {
  const parsed = backup.safeParse(content);
  if (!parsed.success) {
    throw new RequestError(`This is no backup of Seal:\n${z.prettifyError(parsed.error)}`);
  }
  const names = Object.keys(TABLES) as Name[];
  const used = names.find((name) => db.select().from(TABLES[name]).limit(1).get());
  if (used)
    throw new RequestError(`This server is in use already, it has ${used}. Use an empty one`);
  db.transaction((tx) => {
    // A folder may come before the one that it is in.
    tx.run('PRAGMA defer_foreign_keys = ON');
    for (const name of names) {
      for (const row of parsed.data.tables[name]) {
        tx.insert(TABLES[name] as SQLiteTable)
          .values(row)
          .run();
      }
    }
  });
  return Object.fromEntries(names.map((name) => [name, parsed.data.tables[name].length]));
}
