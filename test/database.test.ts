import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actAs } from '../src/core/actor.ts';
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
const SECOND = { ...ENDER, name: 'Second' };

test('takes over the printers once, also into a database that is in use', async () => {
  const file = join(dir, 'data/printers.json');
  await Bun.write(join(dir, 'data/spools.json'), JSON.stringify(SPOOLS));
  await open();
  await Bun.write(file, JSON.stringify([ENDER, SECOND]));
  const { core } = await open();
  const list = () => actAs('owner', () => ['Ender', 'Second'].map((n) => core.printers.config(n)));
  const added = { connection: 'creality' as const, serial: null, hasSecret: false };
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
  expect((await stat(join(dir, 'data/slicer.db'))).mode & 0o777).toBe(0o600);
});
