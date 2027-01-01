import { afterEach, beforeEach, expect, test } from 'bun:test';
import { exists, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actAs } from '../src/core/actor.ts';
import { calibrations, inspections, jobs, spoolPrints } from '../src/db/schema.ts';
import { connect } from './client.ts';
import { FakePrinter } from './fake-printer.ts';
import recorded from './fixtures/printer-status.json';

const PLATE = 'Textured PEI Plate' as const;
const id = (last: number) => `01a2b935-ce53-7357-8795-74b305ab589${last}`;
const job = (last: number, modelId: string) => ({
  id: id(last),
  status: 'done' as const,
  createdAt: '2026-12-01T10:00:00.000Z',
  profileCommit: 'abc',
  modelName: 'part.stl',
  request: { modelId, printer: 'KE', process: 'S', filament: 'PLA', plate: PLATE },
  result: {
    ...{ orcaVersion: '2.5.5', modelSha256: 'abc', layerHeight: 0.2, filamentMillimeters: 800 },
    ...{ printSeconds: 448, filamentGrams: 2 },
    nozzleTemperature: { firstLayer: 220, otherLayers: 210 },
    bedTemperature: { firstLayer: 55, otherLayers: 55 },
  },
});
const own = (kind: string, name: string, inherits: string) => ({
  ...{ type: kind, name, inherits, from: 'User', version: '1.0.0.0' },
});

let dir: string;
let printer: FakePrinter;
let server: Awaited<ReturnType<typeof connect>>;
const data = (...path: string[]) => join(dir, 'data', ...path);
const git = (...args: string[]) => Bun.$`git -C ${data('profiles')} ${args}`.text();
const asOwner = <T>(task: () => T) => actAs('owner', task);
const removeJob = (last: number) => asOwner(() => server.core.cleanup.removeJob(id(last)));
const removeFile = (fileId: string) => asOwner(() => server.core.cleanup.removeFile(fileId));
const removeProfile = (kind: 'machine' | 'process' | 'filament', name: string) =>
  asOwner(() => server.core.cleanup.removeProfile(kind, name));
const removed = () =>
  server.core.audit
    .list()
    .entries.filter(({ action }) => action.endsWith('-removed'))
    .map(({ action, subject }) => `${action} ${subject}`);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cleanup-test-'));
  printer = new FakePrinter();
  const system = (kind: string, name: string) => ({
    ...{ kind, name, formerNames: [], compatiblePrinters: [] },
  });
  const index = {
    profiles: [system('machine', 'KE'), system('process', 'S'), system('filament', 'PLA')],
    settings: { machine: [], process: [], filament: [] },
  };
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(index));
  const ender = { name: 'Ender', host: '192.0.2.1', profile: 'My KE', plate: PLATE };
  await Bun.write(data('printers.json'), JSON.stringify([ender]));
  for (const profile of [
    own('machine', 'My KE', 'KE'),
    own('filament', 'My PLA', 'PLA'),
    own('filament', 'My white PLA', 'My PLA'),
    own('process', 'Fuzzy', 'S'),
  ]) {
    await Bun.write(
      data('profiles', profile.type, `${profile.name}.json`),
      JSON.stringify(profile),
    );
  }
  server = await connect(join(dir, 'orca'), join(dir, 'data'), () => printer.connect());
});
afterEach(async () => {
  printer.stop();
  await rm(dir, { recursive: true, force: true });
});

test('deletes a job with its G-code, and a model once neither the library nor a job needs it', async () => {
  const [shared, single] = [await server.upload(), await server.upload()];
  server.core.db
    .insert(jobs)
    .values([job(1, shared.id), job(2, shared.id), job(3, single.id)])
    .run();
  for (const last of [1, 2, 3]) await Bun.write(data('jobs', id(last), 'part.gcode'), 'G28\n');

  await removeFile(shared.id);
  await removeJob(1);
  expect(await exists(data('jobs', id(1)))).toBe(false);
  expect(await exists(data('models', shared.id))).toBe(true);
  expect((await server.core.jobs.list()).map((entry) => entry.id)).toEqual([id(3), id(2)]);
  expect(await exists(data('jobs', id(2), 'part.gcode'))).toBe(true);

  await removeJob(2);
  expect(await exists(data('models', shared.id))).toBe(false);
  await removeJob(3);
  expect(await exists(data('models', single.id))).toBe(true);
  await removeFile(single.id);
  expect(await exists(data('models', single.id))).toBe(false);
  expect(removed()).toEqual([
    'file-removed bracket.stl',
    ...Array(3).fill('job-removed part.stl'),
    'file-removed bracket.stl',
  ]);
  await expect(removeJob(2)).rejects.toThrow('There is no job');
});

test('keeps a job that is not finished or that an agent wants to print', async () => {
  const { id: spoolId } = await server.call('save_spool', {
    ...{ name: 'White', filamentProfile: 'PLA', remainingGrams: 500 },
  });
  const { result: _, ...unfinished } = { ...job(1, 'm'), status: 'running' as const };
  server.core.db.insert(jobs).values(unfinished).run();
  server.core.db.insert(jobs).values(job(2, 'm')).run();
  await expect(removeJob(1)).rejects.toThrow('not finished');

  await server.call('start_print', { jobId: id(2), printer: 'Ender', spoolId });
  await expect(removeJob(2)).rejects.toThrow('Answer that first');
  const removeSpool = () => asOwner(() => server.core.cleanup.removeSpool(spoolId));
  await expect(removeSpool()).rejects.toThrow('Answer that first');

  const [asked] = asOwner(() => server.core.printRequests.list());
  asOwner(() => server.core.printRequests.refuse(asked?.id ?? ''));
  await removeJob(2);
  await removeSpool();
  expect(await server.core.spools.list()).toEqual([]);
  expect(removed()).toEqual(['spool-removed White', 'job-removed part.stl']);
});

test('a model stays while it is part of another plate', async () => {
  const [first, second] = [await server.upload(), await server.upload()];
  const together = job(1, first.id);
  const piece = { name: 'part.stl', copies: 1, rotation: { x: 0, y: 0, z: 0 }, scale: 1 };
  const objects = [first, second].map(({ id }) => ({ ...piece, modelId: id }));
  const request = { ...together.request, objects };
  server.core.db
    .insert(jobs)
    .values([{ ...together, request }, job(2, second.id)])
    .run();

  for (const { id } of [first, second]) await removeFile(id);
  await removeJob(2);
  expect(await exists(data('models', second.id))).toBe(true);
  await removeJob(1);
  expect(await exists(data('models', first.id))).toBe(false);
  expect(await exists(data('models', second.id))).toBe(false);
});

test('a calibration goes with its job, the others stay', async () => {
  const calibration = (last: number) => ({
    ...{ id: id(last), createdAt: '2026-12-01T10:00:00.000Z', jobId: id(last) },
    ...{ filament: 'My PLA', test: 'flow' as const, printer: 'Ender', process: 'S', before: 1 },
    ...{ scale: { kind: 'samples' as const, samples: [] }, howToRead: '', photos: ['a.jpg'] },
  });
  server.core.db
    .insert(jobs)
    .values([job(1, 'a'), job(2, 'b')])
    .run();
  server.core.db
    .insert(calibrations)
    .values([calibration(1), calibration(2)])
    .run();
  for (const last of [1, 2]) await Bun.write(data('calibrations', id(last), 'a.jpg'), 'photo');

  await expect(removeProfile('filament', 'My PLA')).rejects.toThrow('calibrations');
  await removeJob(1);
  expect((await server.core.calibrations.list()).map((entry) => entry.id)).toEqual([id(2)]);
  expect(await exists(data('calibrations', id(1)))).toBe(false);
  expect(await exists(data('calibrations', id(2), 'a.jpg'))).toBe(true);

  // After a backup was restored, the calibrations are there again, but no jobs.
  server.core.db.delete(jobs).run();
  await expect(removeProfile('filament', 'My PLA')).rejects.toThrow('inherits');
  expect(await server.core.calibrations.list()).toHaveLength(1);
  await removeProfile('filament', 'My white PLA');
  await removeProfile('filament', 'My PLA');
  expect(await server.core.calibrations.list()).toEqual([]);
  expect(await exists(data('calibrations', id(2)))).toBe(false);
});

const DAY_MS = 24 * 60 * 60_000;
const ago = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
/** A check of the print of a job, or of another file. */
const check = (last: number, file: string, at: string) => ({
  ...{ id: `check-${last}`, at, printer: 'Ender', file, layer: 1, photos: 1, reported: false },
});
const fileOf = (last: number) => `part-${id(last).slice(-8)}.gcode`;
const checks = () => server.core.inspections.list().entries.map((entry) => entry.id);

test('the checks of a job go with it, and no others', async () => {
  server.core.db
    .insert(jobs)
    .values([job(1, 'a'), job(2, 'b')])
    .run();
  server.core.db
    .insert(inspections)
    .values([check(1, fileOf(1), ago(0)), check(2, fileOf(2), ago(0)), check(3, '', ago(0))])
    .run();
  await Bun.write(data('inspections', 'check-1', '0.jpg'), 'photo');
  await removeJob(1);
  expect(checks()).toEqual(['check-3', 'check-2']);
  expect(await exists(data('inspections', 'check-1'))).toBe(false);
});

test('deletes jobs that nobody used for 30 days, as long as the owner wants that', async () => {
  const { id: spoolId } = await server.call('save_spool', {
    ...{ name: 'White', filamentProfile: 'PLA', remainingGrams: 500 },
  });
  const old = (last: number) => ({ ...job(last, 'm'), createdAt: ago(31) });
  const setup = { layerChangeGcode: 'G4 P0' };
  const { result: _, ...unfinished } = { ...old(6), status: 'queued' as const };
  server.core.db
    .insert(jobs)
    // Unused, new, printed again, watched, a calibration, not finished.
    .values([old(1), { ...job(2, 'm'), createdAt: ago(29) }, old(3), old(4), { ...old(5), setup }])
    .run();
  server.core.db.insert(jobs).values(unfinished).run();
  server.core.db
    .insert(spoolPrints)
    .values([
      { spoolId, jobId: id(1), grams: 2, startedAt: ago(31) },
      { spoolId, jobId: id(3), grams: 2, startedAt: ago(31) },
      { spoolId, jobId: id(3), grams: 2, startedAt: ago(3) },
    ])
    .run();
  server.core.db
    .insert(inspections)
    .values([
      ...[check(1, fileOf(1), ago(31)), check(2, fileOf(4), ago(31))],
      ...[check(3, fileOf(4), ago(1)), check(4, 'gone.gcode', ago(31)), check(5, '', ago(1))],
    ])
    .run();
  await Bun.write(data('jobs', id(1), 'part.gcode'), 'G28\n');

  const days = (afterDays: number) =>
    asOwner(() => server.core.settings.change({ cleanup: { afterDays } })).cleanup;
  expect(days(0)).toEqual({ afterDays: 0 });
  await server.core.cleanup.removeOld();
  expect(await server.core.jobs.list()).toHaveLength(6);

  days(30);
  await server.core.cleanup.removeOld();
  const left = (await server.core.jobs.list()).map((entry) => entry.id);
  expect(left).toEqual([6, 5, 4, 3, 2].map(id));
  expect(await exists(data('jobs', id(1)))).toBe(false);
  expect(checks()).toEqual(['check-5', 'check-3', 'check-2']);
  expect(server.core.audit.list().entries[0]).toMatchObject({
    ...{ agent: 'Seal', action: 'job-removed', subject: 'part.stl' },
  });
});

test('deletes only a profile that nothing uses, and keeps its history', async () => {
  const spool = { name: 'White', filamentProfile: 'My white PLA', remainingGrams: 500 };
  const { id: spoolId } = await server.call('save_spool', spool);
  const before = (await git('rev-parse', 'HEAD')).trim();
  const refused = [
    ['filament', 'My white PLA', 'The spool "White" uses'],
    ['filament', 'My PLA', '"My white PLA" inherits'],
    ['machine', 'My KE', 'The printer "Ender" uses'],
    ['process', 'S', 'of your own'],
    ['process', '../filament/My PLA', 'not a valid'],
  ] as const;
  for (const [kind, name, reason] of refused) {
    await expect(removeProfile(kind, name)).rejects.toThrow(reason);
  }
  expect((await git('rev-parse', 'HEAD')).trim()).toBe(before);

  await removeProfile('process', 'Fuzzy');
  await asOwner(() => server.core.cleanup.removeSpool(spoolId));
  await removeProfile('filament', 'My white PLA');
  await removeProfile('filament', 'My PLA');
  expect(await git('status', '--porcelain')).toBe('');
  expect((await git('ls-files')).trim()).toBe('machine/My KE.json');
  expect(JSON.parse(await git('show', `${before}:process/Fuzzy.json`))).toMatchObject({
    name: 'Fuzzy',
  });
  expect((await server.core.profiles.list('process')).profiles.map(({ name }) => name)).toEqual([
    'S',
  ]);
});

test('a broken profile hides no others, and can be deleted', async () => {
  await Bun.write(data('profiles/filament/Broken.json'), '{ "name": ');
  await Bun.write(data('profiles/filament/List.json'), '[]');
  const orphan = own('filament', 'Orphan', 'Gone from Orca');
  await Bun.write(data('profiles/filament/Orphan.json'), JSON.stringify(orphan));
  server = await connect(join(dir, 'orca'), data(), () => printer.connect());
  for (const wanted of [undefined, ['My KE']]) {
    const { profiles } = await server.core.profiles.list('filament', { printer: wanted });
    const problems = Object.fromEntries(profiles.map(({ name, problem }) => [name, problem]));
    expect(problems).toEqual({
      Broken: expect.stringContaining('is broken'),
      List: expect.stringContaining('is broken'),
      Orphan: expect.stringContaining('Gone from Orca'),
      'My PLA': undefined,
      'My white PLA': undefined,
      PLA: undefined,
    });
  }
  await removeProfile('filament', 'My white PLA');
  await removeProfile('filament', 'Broken');
});

test('an agent deletes with the tools that the owner turned on, and only with those', async () => {
  const allow = (...tools: string[]) =>
    asOwner(() =>
      server.core.settings.change({ tools: Object.fromEntries(tools.map((name) => [name, true])) }),
    );
  server.core.db
    .insert(jobs)
    .values([job(1, 'm'), job(2, 'm')])
    .run();
  const spool = { filamentProfile: 'My white PLA', remainingGrams: 500 };
  const { id: spoolId } = await server.call('save_spool', { ...spool, name: 'White' });
  const guide = await server.call('write_document', { name: 'guide.md', text: '# Hi' });
  const project = await server.call('save_folder', { name: 'Lamp' });
  const inside = await server.call('write_document', {
    ...{ name: 'inside.md', text: '# In', folderId: project.id },
  });
  await expect(server.call('delete_job', { id: id(1) })).rejects.toThrow('disabled');

  allow('delete_job');
  expect(await server.call('delete_job', { id: id(1) })).toEqual({ deleted: true });
  // The key opens the web API too, and the other tools are still off.
  expect((await server.api('DELETE', `/jobs/${id(2)}`)).status).toBe(200);
  for (const path of [`/files/${guide.id}`, `/folders/${project.id}`, `/spools/${spoolId}`]) {
    expect([path, (await server.api('DELETE', path)).status]).toEqual([path, 403]);
  }

  allow('delete_file', 'delete_folder', 'delete_spool', 'delete_profile');
  await server.call('delete_file', { id: guide.id });
  await server.call('delete_folder', { id: project.id });
  expect(server.core.library.list()).toEqual({ folders: [], files: [] });
  expect(await exists(data('documents', inside.id))).toBe(false);
  // What something else needs stays for agents too.
  const white = { kind: 'filament', name: 'My white PLA' };
  await expect(server.call('delete_profile', white)).rejects.toThrow('The spool "White"');
  await server.call('delete_spool', { id: spoolId });
  await server.call('delete_profile', white);
  await expect(server.call('delete_profile', { ...white, name: 'PLA' })).rejects.toThrow();
  expect(removed()).toHaveLength(7);
  const { entries } = server.core.audit.list();
  expect(entries.find(({ action }) => action === 'profile-removed')?.agent).toBeString();
});

test('an agent cannot delete the job that prints right now, but the owner can', async () => {
  asOwner(() => server.core.settings.change({ tools: { delete_job: true } }));
  server.core.db.insert(jobs).values(job(1, 'm')).run();
  printer.status = {
    ...recorded,
    printFileName: `/usr/data/printer_data/gcodes/part-${id(1).slice(-8)}.gcode`,
  };
  await expect(server.call('delete_job', { id: id(1) })).rejects.toThrow('right now');
  await removeJob(1);
  expect(await server.core.jobs.list()).toEqual([]);
});

test('no agent deletes or stops anything on its own', async () => {
  server.core.db.insert(jobs).values(job(1, 'm')).run();
  const { id: spoolId } = await server.call('save_spool', {
    ...{ name: 'White', filamentProfile: 'PLA', remainingGrams: 500 },
  });
  const refused: [string, string, object?][] = [
    ['DELETE', `/jobs/${id(1)}`],
    ['DELETE', `/spools/${spoolId}`],
    ['DELETE', '/profiles/process/Fuzzy'],
    ['POST', '/printers/Ender/control', { action: 'stop', file: 'part.gcode' }],
  ];
  for (const [method, path, content] of refused) {
    const { status } = await server.api(method, path, content);
    expect([path, status]).toEqual([path, 403]);
  }
  expect(await server.core.jobs.list()).toHaveLength(1);
  expect(await server.core.spools.list()).toHaveLength(1);
  expect(removed()).toEqual([]);
});

test('starts although a commit was cut off and left its locks', async () => {
  await Bun.write(
    data('profiles/filament/New.json'),
    JSON.stringify(own('filament', 'New', 'PLA')),
  );
  for (const lock of ['index.lock', 'HEAD.lock', 'refs/heads/main.lock']) {
    await Bun.write(data('profiles/.git', lock), '');
  }
  const again = await connect(join(dir, 'orca'), data(), () => printer.connect());
  expect(await git('status', '--porcelain')).toBe('');
  const { profiles } = await again.core.profiles.list('filament');
  expect(profiles.map(({ name }) => name)).toContain('New');
});
