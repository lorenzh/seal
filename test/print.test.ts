import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrintPlan, StartedPrint } from '../src/core/prints.ts';
import { jobs, printers } from '../src/db/schema.ts';
import type { SystemProfileIndex } from '../src/orca/system-profiles.ts';
import { readStatus } from '../src/printer/creality.ts';
import { connect } from './client.ts';
import { FakePrinter } from './fake-printer.ts';
import recorded from './fixtures/printer-status.json';

const profile = (kind: 'machine' | 'process' | 'filament', name: string) => ({
  ...{ vendor: 'V', kind, name, formerNames: [], compatiblePrinters: [] },
});
const INDEX: SystemProfileIndex = {
  profiles: [
    ...[profile('machine', 'KE'), profile('machine', 'K1'), profile('process', 'Standard')],
    ...[profile('filament', 'PLA'), profile('filament', 'PETG')],
  ],
  settings: { machine: [], process: [], filament: [] },
};
const JOB_ID = '01a2b935-ce53-7357-8795-74b305ab5897';
const JOB = {
  id: JOB_ID,
  status: 'done' as const,
  createdAt: '2026-12-01T10:00:00.000Z',
  profileCommit: 'abc',
  modelName: 'My part ü.stl',
  request: {
    ...{ modelId: 'm', printer: 'KE', process: 'Standard', filament: 'PLA' },
    plate: 'Textured PEI Plate' as const,
  },
  result: {
    ...{ orcaVersion: '2.5.5', modelSha256: 'abc', layerHeight: 0.2, filamentMillimeters: 800 },
    printSeconds: 448.7,
    filamentGrams: 2.5593,
    nozzleTemperature: { firstLayer: 220, otherLayers: 210 },
    bedTemperature: { firstLayer: 55, otherLayers: 55 },
  },
};
const PRINTER = { name: 'Ender', host: '192.0.2.1', profile: 'KE', plate: 'Textured PEI Plate' };
const FILE = 'My_part_-05ab5897.gcode';

let dir: string;
let printer: FakePrinter;
let server: Awaited<ReturnType<typeof connect>>;
let spoolId: string;

const changePrinter = (changes: Partial<typeof printers.$inferInsert>) =>
  server.core.db.update(printers).set(changes).run();
const startPrint = (changes: object = {}) =>
  server.print({ jobId: JOB_ID, printer: 'Ender', spoolId, ...changes }) as Promise<PrintPlan>;
const finishPrint = async (confirmationCode: string) =>
  (await startPrint({ confirmationCode })) as unknown as StartedPrint;
const remaining = async () =>
  (await server.call('list_spools', {})).map((s: { remainingGrams: number }) => s.remainingGrams);
/** Everything that would have changed something on a real printer. */
const printerTouched = () =>
  printer.uploads.size > 0 || printer.commands.some((command) => command.method === 'set');

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'print-test-'));
  printer = new FakePrinter();
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(INDEX));
  await Bun.write(join(dir, 'data/printers.json'), JSON.stringify([PRINTER]));
  await Bun.write(join(dir, 'data/jobs', JOB_ID, 'My part ü.gcode'), 'G28\n');
  server = await connect(join(dir, 'orca'), join(dir, 'data'), () => printer.connect());
  server.core.db.insert(jobs).values(JOB).run();
  const spool = { filamentProfile: 'PLA', remainingGrams: 500 };
  spoolId = (await server.call('save_spool', { name: 'White', ...spool })).id;
  await server.call('save_spool', { name: 'Black', ...spool });
});
afterEach(async () => {
  printer.stop();
  await rm(dir, { recursive: true, force: true });
});

test('reads the status of a working printer', () => {
  expect(readStatus(recorded)).toEqual({
    ...{ state: 'printing', ready: false, camera: true, errorCode: 0 },
    file: 'part.gcode',
    ...{ progressPercent: 71, layer: 35, totalLayers: 134, secondsLeft: 10656 },
    nozzle: { temperature: 210.17, target: 210 },
    homed: true,
    position: { x: 158.86, y: 18.21, z: 6.87 },
    bed: { temperature: 59.99, target: 60 },
  });
});

test.each([
  ['the last layer takes long', { printJobTime: 4560, printLeftTime: 360 }, 93],
  ['it is almost done', { printJobTime: 4900, printLeftTime: 1 }, 99],
  ['no time is left, but it still prints', { printJobTime: 4920, printLeftTime: 0 }, 99],
  ['no layer began', { layer: 0, printProgress: 0, printJobTime: 300, printLeftTime: 4560 }, 0],
  ['it is finished', { state: 2, printProgress: 100, printJobTime: 4920, printLeftTime: 0 }, 100],
  ['it does not tell the time', { layer: 3, printJobTime: 0, printLeftTime: 0 }, 84],
])('shows the progress when %s', (_, raw, progressPercent) => {
  const last = { state: 1, deviceState: 1, printProgress: 84, layer: 15, TotalLayer: 15 };
  expect(readStatus({ ...last, ...raw })).toMatchObject({ progressPercent });
});

test.each([
  ['idle', { state: 0, deviceState: 0 }, true],
  ['busy', { state: 0, deviceState: 1 }, false], // For a moment while a print pauses or goes on.
  ['paused', { state: 5, deviceState: 0 }, false],
  ['stopped', { state: 4, deviceState: 0 }, true],
  ['unknown', { state: 9, deviceState: 0 }, false],
  ['finished', { state: 2, deviceState: 0, err: { errcode: 7 } }, false],
  ['finished', { state: 2, deviceState: 0, repoPlrStatus: 1 }, false],
] as const)('%s with %o is ready: %p', (state, raw, ready) => {
  expect(readStatus(raw)).toMatchObject({ state, ready });
});

test('asks first, then prints and subtracts the filament from that spool only', async () => {
  const plan = await startPrint();
  expect(plan).toMatchObject({ started: false });
  for (const fact of ['My part ü.stl', '8 min', '2.6 g of "White"', '220 °C', 'Textured PEI']) {
    expect(plan.question).toContain(fact);
  }
  expect(printerTouched()).toBe(false);
  expect(await remaining()).toEqual([500, 500]);

  const { confirmationCode } = plan;
  const print = await finishPrint(confirmationCode);
  expect(print).toMatchObject({ started: true, file: FILE });
  expect(printer.uploads.get(FILE)).toBe('G28\n');
  expect(printer.commands.filter((command) => command.method === 'set')).toEqual([
    { method: 'set', params: { opGcodeFile: `printprt:/usr/data/printer_data/gcodes/${FILE}` } },
  ]);
  expect(await remaining()).toEqual([497.44, 500]);
  expect(print.spool.prints).toMatchObject([{ jobId: JOB_ID, grams: 2.5593 }]);
});

test('an agent finds an earlier job, and when it was printed', async () => {
  const other = JOB_ID.replace('5897', '5898');
  server.core.db
    .insert(jobs)
    .values({ ...JOB, id: other, modelName: 'Other.stl' })
    .run();
  await finishPrint((await startPrint()).confirmationCode);
  const { total, jobs: found } = await server.call('list_jobs', {});
  expect(total).toBe(2);
  expect(found).toMatchObject([
    { modelName: 'Other.stl', prints: [] },
    {
      ...{ id: JOB_ID, status: 'done', filamentGrams: 2.5593, request: { filament: 'PLA' } },
      prints: [{ spoolId, spool: 'White', startedAt: expect.any(String) }],
    },
  ]);
  expect(await server.call('list_jobs', { search: 'MY PART', limit: 1 })).toMatchObject({
    ...{ total: 1, jobs: [{ id: JOB_ID }] },
  });
});

test('a confirmation is good for one start of one print', async () => {
  const other = (await server.call('list_spools', {}))[1].id;
  const { confirmationCode } = await startPrint();
  await expect(startPrint({ confirmationCode: 'yes' })).rejects.toThrow('not valid');
  await expect(startPrint({ confirmationCode, spoolId: other })).rejects.toThrow('not valid');
  expect(printerTouched()).toBe(false);

  // Two calls with the same code at the same time start one print.
  const results = await Promise.allSettled([
    startPrint({ confirmationCode }),
    startPrint({ confirmationCode }),
  ]);
  expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
  expect(printer.commands.filter((command) => command.method === 'set')).toHaveLength(1);
  expect(await remaining()).toEqual([497.44, 500]);
});

test('never touches a printer that is working', async () => {
  const { confirmationCode } = await startPrint();
  printer.status = { ...recorded };
  await expect(startPrint()).rejects.toThrow('Ender is not ready, it is printing');
  await expect(startPrint({ confirmationCode })).rejects.toThrow('not ready');
  expect(await server.call('list_printers', {})).toMatchObject([
    { name: 'Ender', online: true, status: { state: 'printing', progressPercent: 71 } },
  ]);
  expect(printer.uploads.size).toBe(0);
  expect(printer.commands).toEqual([]);
});

test.each([
  [
    'the job is not done',
    () => server.core.db.update(jobs).set({ status: 'failed' }).run(),
    'it is failed',
  ],
  ['the job is for another printer', () => changePrinter({ profile: 'K1' }), 'not for'],
  ['the plate was changed', () => changePrinter({ plate: 'Cool Plate' }), 'has the Cool Plate'],
  [
    'the spool holds another filament',
    () => server.call('save_spool', { id: spoolId, filamentProfile: 'PETG' }),
    'the spool needs "PETG"',
  ],
  [
    'the spool is nearly empty',
    () => server.call('save_spool', { id: spoolId, remainingGrams: 2.5 }),
    'has 2.5 g left',
  ],
])('refuses when %s, also after the yes', async (_, change, message) => {
  const { confirmationCode } = await startPrint();
  await change();
  await expect(startPrint()).rejects.toThrow(message);
  await expect(startPrint({ confirmationCode })).rejects.toThrow(message);
  expect(printerTouched()).toBe(false);
});

test.each([
  ['ignores start', 'Look at the printer', 1],
  ['loses upload', 'Nothing was started', 0],
  ['busy after upload', 'not ready', 0],
] as const)('subtracts nothing when the printer %s', async (fault, message, starts) => {
  printer.fault = fault;
  const { confirmationCode } = await startPrint();
  await expect(startPrint({ confirmationCode })).rejects.toThrow(message);
  expect(printer.commands.filter((command) => command.method === 'set')).toHaveLength(starts);
  expect(await remaining()).toEqual([500, 500]);
  // A retry needs a new yes.
  await expect(startPrint({ confirmationCode })).rejects.toThrow('not valid');
});

test('refuses to upload to an unknown printer model', async () => {
  printer.model = 'K1';
  const { confirmationCode } = await startPrint();
  await expect(startPrint({ confirmationCode })).rejects.toThrow('model K1');
  expect(printerTouched()).toBe(false);
});

test('shows a printer that is off', async () => {
  printer.stop();
  expect(await server.call('list_printers', {})).toMatchObject([{ online: false }]);
});

test('corrects a spool without losing the rest of it', async () => {
  const spool = await server.call('save_spool', { id: spoolId, remainingGrams: 320 });
  expect(spool).toMatchObject({ name: 'White', filamentProfile: 'PLA', remainingGrams: 320 });
  expect(await remaining()).toEqual([320, 500]);
  await expect(server.call('save_spool', { name: 'Red' })).rejects.toThrow('needs name');
  await expect(server.call('save_spool', { id: spoolId, filamentProfile: 'ABS' })).rejects.toThrow(
    'no filament profile "ABS"',
  );
});

test('slices for the plate on the printer unless told otherwise', async () => {
  const { id: modelId } = await server.upload();
  const { plate: _, ...request } = JOB.request;
  const job = await server.call('slice', { ...request, modelId });
  expect(job.request.plate).toBe('Textured PEI Plate');
  // The job fails, these profiles do not exist. Wait for it, or it outlives its data directory.
  while (['queued', 'running'].includes((await server.call('get_job', { id: job.id })).status)) {
    await Bun.sleep(20);
  }
  await expect(server.call('slice', { ...request, modelId, printer: 'K1' })).rejects.toThrow(
    'Name the build plate',
  );
});
