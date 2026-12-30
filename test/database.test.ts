import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actAs } from '../src/core/actor.ts';
import { Audit } from '../src/core/audit.ts';
import { Cameras } from '../src/core/cameras.ts';
import { Settings } from '../src/core/settings.ts';
import { exportBackup, restoreBackup } from '../src/db/backup.ts';
import { openDatabase } from '../src/db/database.ts';
import {
  calibrations,
  cameras,
  files,
  folders,
  printers,
  spoolPrints,
  spools,
} from '../src/db/schema.ts';
import type { SystemProfileIndex } from '../src/orca/system-profiles.ts';
import { connect } from './client.ts';

const INDEX: SystemProfileIndex = {
  profiles: [
    { vendor: 'V', kind: 'filament', name: 'PLA', formerNames: [], compatiblePrinters: [] },
  ],
  settings: { machine: [], process: [], filament: [] },
};
const [OLD, NEW] = ['01a2b935-ce53-7357-8795-74b305ab5891', '01a2b935-ce53-7357-8795-74b305ab5892'];
const SPOOLS = [
  {
    ...{ id: 'b', name: 'White', filamentProfile: 'PLA', remainingGrams: 497.44, color: '#ffffff' },
    prints: [
      { jobId: OLD, grams: 2.5593, startedAt: '2026-12-01T10:00:00.000Z' },
      { jobId: OLD, grams: 1, startedAt: '2026-11-01T10:00:00.000Z' },
    ],
  },
  { id: 'a', name: 'Black', filamentProfile: 'PLA', remainingGrams: 0, prints: [] },
];
const JOB = {
  ...{ createdAt: '2026-12-01T10:00:00.000Z', modelName: 'a.stl', profileCommit: 'abc' },
  request: { modelId: 'm', printer: 'KE', process: 'P', filament: 'PLA', plate: 'Cool Plate' },
};
const CALIBRATION = {
  ...{ id: NEW, createdAt: JOB.createdAt, filament: 'PLA', test: 'temperature', printer: 'Ender' },
  ...{ process: 'P', jobId: OLD, before: 220, howToRead: 'Look', photos: ['a.jpg'] },
  scale: { kind: 'samples', samples: [{ label: '220 °C', value: 220 }] },
  result: { value: 220, revision: null, at: JOB.createdAt },
};

let dir: string;
const open = () => connect(join(dir, 'orca'), join(dir, 'data'));
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'database-test-'));
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(INDEX));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

test('takes over the files from before the database once, without changing them', async () => {
  const jobs = [
    { id: OLD, status: 'failed', finishedAt: JOB.createdAt, error: 'x', ...JOB },
    { id: NEW, status: 'failed', finishedAt: JOB.createdAt, error: 'y', ...JOB },
  ];
  const file = join(dir, 'data/spools.json');
  await Bun.write(file, JSON.stringify(SPOOLS));
  for (const job of jobs) {
    await Bun.write(join(dir, 'data/jobs', job.id, 'job.json'), JSON.stringify(job));
  }
  await Bun.write(
    join(dir, 'data/calibrations', NEW, 'calibration.json'),
    JSON.stringify(CALIBRATION),
  );

  const server = await open();
  expect((await server.api('GET', '/spools')).body).toEqual(SPOOLS);
  expect((await server.api('GET', '/jobs')).body).toEqual(jobs.toReversed());
  expect((await server.api('GET', '/calibrations')).body).toEqual([CALIBRATION]);
  await server.api('PATCH', '/spools/a', { remainingGrams: 700 });

  const restarted = await open();
  const { body } = await restarted.api('GET', '/spools');
  expect(body).toEqual([SPOOLS[0], { ...SPOOLS[1], remainingGrams: 700 }]);
  expect(await Bun.file(file).json()).toEqual(SPOOLS);
});

test('takes over nothing when a file is broken, and starts once it is repaired', async () => {
  const file = join(dir, 'data/jobs', NEW, 'job.json');
  await Bun.write(join(dir, 'data/spools.json'), JSON.stringify(SPOOLS));
  await Bun.write(file, JSON.stringify({ id: NEW, status: 'done' }));
  await expect(open()).rejects.toThrow('NOT NULL');
  await Bun.write(file, JSON.stringify({ id: NEW, status: 'failed', error: 'x', ...JOB }));
  expect((await (await open()).api('GET', '/spools')).body).toEqual(SPOOLS);
});

const ENDER = { name: 'Ender', host: '192.0.2.1', profile: 'KE', plate: 'Cool Plate' };
const AREA = { x: 0, y: 40, width: 50, height: 60 };
const SECOND = { ...ENDER, name: 'Second' };

test('takes over the printers once, also into a database that is in use', async () => {
  const file = join(dir, 'data/printers.json');
  await Bun.write(join(dir, 'data/spools.json'), JSON.stringify(SPOOLS));
  await open();
  await Bun.write(file, JSON.stringify([ENDER, SECOND]));
  const { core } = await open();
  const list = () => actAs('owner', () => ['Ender', 'Second'].map((n) => core.printers.config(n)));
  const added = {
    ...{ connection: 'creality' as const, serial: null, hasSecret: false },
    cameras: ['printer'],
    area: { x: 0, y: 30, width: 100, height: 70 },
    areaLive: false,
  };
  expect(list()).toEqual(
    [ENDER, SECOND].map((p) => ({ ...p, ...added })) as ReturnType<typeof list>,
  );
  expect(await Bun.file(file).exists()).toBe(false);
  expect(await Bun.file(`${file}.imported`).json()).toEqual([ENDER, SECOND]);

  // They must not come back after the owner removed the last one.
  actAs('owner', () => ['Ender', 'Second'].map((name) => core.printers.remove(name)));
  expect((await open()).core.printers.hasAny()).toBe(false);
});

test('does not start with a broken list of printers, and leaves the file alone', async () => {
  const file = join(dir, 'data/printers.json');
  await Bun.write(file, JSON.stringify([ENDER, { ...SECOND, plate: 'Glass' }]));
  await expect(open()).rejects.toThrow('printers.json');
  expect(await Bun.file(file).exists()).toBe(true);
  await Bun.write(file, JSON.stringify([ENDER]));
  expect((await open()).core.printers.hasAny()).toBe(true);
});

test('only the server can read the database file', async () => {
  await open();
  expect((await stat(join(dir, 'data/seal.db'))).mode & 0o777).toBe(0o600);
});

test('a backup brings everything back except the secrets, and only into a new server', async () => {
  const { core } = await open();
  await Bun.write(join(dir, 'data/models/m/part.stl'), 'solid');
  const at = JOB.createdAt;
  const { db } = core;
  // The folder comes before its project.
  db.transaction((tx) => {
    tx.run('PRAGMA defer_foreign_keys = ON');
    tx.insert(folders)
      .values([
        { id: 'a', name: 'Feet', parentId: 'b' },
        { id: 'b', name: 'Lamp', parentId: null },
      ])
      .run();
  });
  const file = { id: 'm', name: 'part.stl', kind: 'model' as const, folderId: 'a', bytes: 5 };
  db.insert(files)
    .values({ ...file, addedAt: at })
    .run();
  const spool = { id: 's', name: 'White', filamentProfile: 'PLA', remainingGrams: 497.44 };
  db.insert(spools).values(spool).run();
  db.insert(spoolPrints).values({ spoolId: 's', jobId: OLD, grams: 2.5, startedAt: at }).run();
  db.insert(calibrations)
    .values(CALIBRATION as typeof calibrations.$inferInsert)
    .run();
  const prusa = { ...SECOND, connection: 'prusalink' as const, secret: 'printer-secret' };
  db.insert(printers)
    .values({ ...prusa, cameras: ['printer', 'c'], area: AREA } as typeof printers.$inferInsert)
    .run();
  const url = 'http://me:camera-secret@192.0.2.30/shot';
  db.insert(cameras)
    .values({ id: 'c', name: 'Top', url, area: { ...AREA, x: 10 } })
    .run();
  actAs('owner', () =>
    core.settings.change({ monitoring: { on: true, key: 'ts-key', firstLayers: 7 } }),
  );

  const text = JSON.stringify(exportBackup(db));
  for (const secret of ['printer-secret', 'camera-secret', 'ts-key', 'a.jpg'])
    expect(text).not.toContain(secret);
  const names = Object.keys(JSON.parse(text).tables);
  expect(names).toEqual(
    'folders files spools spoolPrints calibrations cameras printers settings'.split(' '),
  );

  const fresh = await openDatabase(join(dir, 'new'));
  expect(() => restoreBackup(fresh, { version: 2 })).toThrow('no backup');
  expect(restoreBackup(fresh, JSON.parse(text))).toMatchObject({ folders: 2, files: 1, spools: 1 });
  expect(JSON.stringify(exportBackup(fresh))).toBe(text);
  const restored = new Cameras(fresh, new Audit(fresh));
  await expect(restored.photo('c')).rejects.toThrow('Enter the address of the camera Top again');
  const { monitoring } = new Settings(fresh, new Audit(fresh)).get();
  expect(monitoring).toMatchObject({ on: false, key: '', firstLayers: 7 });
  expect(() => restoreBackup(fresh, JSON.parse(text))).toThrow('in use already');

  // One from before there were cameras.
  const { version, tables } = JSON.parse(text);
  const { cameras: _, ...older } = tables;
  older.settings = older.settings.map((row: { name: string; value: object }) =>
    row.name === 'monitoring' ? { ...row, value: { ...row.value, cutPercent: 40 } } : row,
  );
  older.printers = older.printers.map(
    ({ cameras: _, area: __, ...printer }: Record<string, unknown>) => printer,
  );
  const second = await openDatabase(join(dir, 'older'));
  expect(restoreBackup(second, { version, tables: older })).toMatchObject({ cameras: 0 });
  const below = { x: 0, y: 40, width: 100, height: 60 };
  expect(second.select().from(printers).get()).toMatchObject({ cameras: ['printer'], area: below });
  expect(JSON.stringify(exportBackup(second))).not.toContain('cutPercent');

  // One from the days when a camera only cut off the top.
  const { area: __, ...top } = tables.cameras[0];
  const third = await openDatabase(join(dir, 'cut'));
  restoreBackup(third, { version, tables: { ...tables, cameras: [{ ...top, cutPercent: 40 }] } });
  expect(third.select().from(cameras).get()?.area).toEqual(below);
  expect(third.select().from(printers).get()?.area).toEqual(AREA);
});
