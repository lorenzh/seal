import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, URL_BASE } from './client.ts';
import desktop from './fixtures/bracket.desktop.json';
import { toolpathSha256 } from './toolpath.ts';

const { ORCA_HOME = '' } = Bun.env;
const KE = 'Creality Ender-3 V3 KE 0.4 nozzle';
const PETG = 'CR-PETG @Ender-3 V3 KE-all';
const PLA = 'PolyTerra PLA @System';
const REQUEST = {
  printer: KE,
  process: '0.20mm Standard @Creality Ender3V3KE',
  filament: PETG,
  plate: 'High Temp Plate',
};

// Needs the pinned Orca. `bun run test:orca` runs these in the container.
describe.skipIf(!ORCA_HOME)('server with Orca', () => {
  let dir: string;
  let server: Awaited<ReturnType<typeof connect>>;
  let modelId: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'server-test-'));
    server = await connect(ORCA_HOME, dir);
    modelId = (await server.upload()).id;
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const createFilament = (name: string, settings: object, inherits = PLA) =>
    server.call('save_profile', {
      ...{ kind: 'filament', name, inherits, settings, revision: null, reason: `Add ${name}` },
    });
  const gitLog = (...args: string[]) => Bun.$`git -C ${join(dir, 'profiles')} log ${args}`.text();

  test('slices an upload like desktop Orca', async () => {
    const { id } = await server.call('slice', { ...REQUEST, modelId });
    const job = await server.call('get_job', { id });
    expect(job).toMatchObject({
      status: 'done',
      modelName: 'bracket.stl',
      gcodeUrl: expect.stringContaining(`${URL_BASE}/jobs/${id}/gcode?key=`),
      profileCommit: (await gitLog('-1', '--format=%H')).trim(),
      result: { orcaVersion: desktop.orcaVersion, bedTemperature: desktop.bedTemperature },
    });
    const gcode = await server.request(`/jobs/${id}/gcode`);
    expect(gcode.headers.get('Content-Disposition')).toContain('bracket.gcode');
    expect(toolpathSha256(await gcode.text())).toBe(desktop.toolpathSha256);
  });

  test('slices several models as one job and names it after them', async () => {
    const other = (await server.upload('bracket.stl', 'other.stl')).id;
    const objects = [
      { modelId, copies: 2 },
      { modelId: other, rotation: { x: 90 }, scale: 1.5 },
    ];
    const { id } = await server.call('slice', { ...REQUEST, objects });
    const job = await server.call('get_job', { id });
    expect(job).toMatchObject({
      status: 'done',
      modelName: 'bracket and 2 more.stl',
      request: {
        modelId,
        objects: [
          { name: 'bracket.stl', copies: 2, rotation: { x: 0, y: 0, z: 0 }, scale: 1 },
          { name: 'other.stl', copies: 1, rotation: { x: 90, y: 0, z: 0 }, scale: 1.5 },
        ],
      },
    });
    const gcode = await (await server.request(`/jobs/${id}/gcode`)).text();
    expect(new Set(gcode.match(/^; printing object .*$/gm)).size).toBe(3);

    // One model as it is stays the simple job, whichever way it is given.
    const plain = await server.call('slice', { ...REQUEST, objects: [{ modelId, copies: 1 }] });
    expect(plain.request.objects).toBeUndefined();
    const { gcodeUrl } = await server.call('get_job', { id: plain.id });
    const text = await (await server.request(gcodeUrl)).text();
    expect(toolpathSha256(text)).toBe(desktop.toolpathSha256);
    await expect(server.call('slice', { ...REQUEST, modelId, objects })).rejects.toThrow('either');
    await expect(server.call('slice', REQUEST)).rejects.toThrow('either');
  });

  test("reports Orca's reason for a broken model", async () => {
    const response = await server.request('/api/files?name=broken.stl', {
      method: 'POST',
      body: 'x',
    });
    const broken = (await response.json()) as { id: string };
    const { id } = await server.call('slice', { ...REQUEST, modelId: broken.id });
    const job = await server.call('get_job', { id });
    expect(job).toMatchObject({ status: 'failed', error: expect.stringContaining('model file') });
    expect((await server.request(`/jobs/${id}/gcode`)).status).toBe(400);
  });

  test('lists only profiles that fit the printer', async () => {
    const processes = await server.call('list_profiles', { kind: 'process', printer: KE });
    expect(processes.profiles.map((profile: { name: string }) => profile.name)).toEqual([
      '0.12mm Fine @Creality Ender3V3KE',
      '0.16mm Optimal @Creality Ender3V3KE',
      '0.20mm Standard @Creality Ender3V3KE',
      '0.24mm Draft @Creality Ender3V3KE',
    ]);
    const k1 = { kind: 'filament', search: 'Generic PETG @K1_CFS-C-all' };
    expect(await server.call('list_profiles', k1)).toMatchObject({ total: 1 });
    expect(await server.call('list_profiles', { ...k1, printer: KE })).toMatchObject({ total: 0 });
  });

  test('refuses a filament for another printer, also behind a user profile', async () => {
    const filament = 'Generic PETG @K1_CFS-C-all';
    await createFilament('My K1 PETG', {}, filament);
    for (const name of [filament, 'My K1 PETG']) {
      const call = server.call('slice', { ...REQUEST, modelId, filament: name });
      await expect(call).rejects.toThrow('not made for');
    }
  });

  test('accepts a user printer wherever its system printer fits', async () => {
    await server.call('save_profile', {
      ...{ kind: 'machine', name: 'My KE', inherits: KE, revision: null, reason: 'Add my printer' },
      settings: { retraction_length: '0.6' },
    });
    const { id } = await server.call('slice', { ...REQUEST, modelId, printer: 'My KE' });
    expect(await server.call('get_job', { id })).toMatchObject({ status: 'done' });
  });

  test('saves a profile as a commit and changes only what was asked', async () => {
    const created = await createFilament('My PLA', {
      nozzle_temperature: '210',
      hot_plate_temp: ['60'],
      filament_flow_ratio: '0.950',
    });
    expect(created.ownSettings).toEqual({
      nozzle_temperature: ['210'],
      hot_plate_temp: ['60'],
      filament_flow_ratio: ['0.95'],
    });
    // Inherited from two different levels.
    expect(created.settings).toMatchObject({
      nozzle_temperature_initial_layer: ['220'],
      filament_vendor: ['Polymaker'],
    });

    const neighbour = await createFilament('My other PLA', { nozzle_temperature: '205' });
    const changed = await server.call('save_profile', {
      ...{ kind: 'filament', name: 'My PLA', revision: created.revision },
      settings: { nozzle_temperature: '215', hot_plate_temp: null },
      reason: 'Better layer adhesion',
    });
    expect(changed.settings).toMatchObject({
      nozzle_temperature: ['215'],
      hot_plate_temp: ['55'],
      filament_flow_ratio: ['0.95'],
    });
    const log = await gitLog('-1', '--name-only', '--format=%H %s');
    expect(log.trim()).toBe(`${changed.revision} Better layer adhesion\n\nfilament/My PLA.json`);
    const { kind, name } = neighbour;
    expect(await server.call('get_profile', { kind, name })).toEqual(neighbour);
  });

  test('refuses to overwrite a change it has not seen', async () => {
    const save = (revision: string | null, temperature: string) =>
      server.call('save_profile', {
        ...{ kind: 'filament', name: 'Shared PLA', inherits: PLA, revision, reason: 'Test' },
        settings: { nozzle_temperature: temperature },
      });
    const { revision } = await save(null, '201');
    // Two agents that read the same revision and save at the same time.
    const results = await Promise.allSettled([save(revision, '202'), save(revision, '203')]);
    // Either one may come first, but only one may win.
    const winner = results.findIndex((result) => result.status === 'fulfilled');
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    await expect(save(null, '204')).rejects.toThrow('Read it again');
    const profile = await server.call('get_profile', { kind: 'filament', name: 'Shared PLA' });
    expect(profile.settings.nozzle_temperature).toEqual([['202', '203'][winner] ?? '']);
  });

  test.each([
    ['nozzle_temperature', '21O', 'as ["21"]'],
    ['nozle_temperature', '210', 'no setting'],
    ['layer_height', '0.2', 'not a filament setting'],
    ['inherits', KE, 'not a setting'],
  ])('refuses %s = %s, which Orca would accept silently', async (setting, value, message) => {
    const before = await gitLog('--format=%H');
    await expect(createFilament('Bad PLA', { [setting]: value })).rejects.toThrow(message);
    expect(await gitLog('--format=%H')).toBe(before);
    await expect(server.call('get_profile', { kind: 'filament', name: 'Bad PLA' })).rejects.toThrow(
      'no filament profile',
    );
  });

  test('refuses to change a system profile or to create a loop', async () => {
    await expect(createFilament(PETG, {})).rejects.toThrow('system profile');
    const a = await createFilament('Loop A', { nozzle_temperature: '201' });
    await createFilament('Loop B', {}, 'Loop A');
    const call = server.call('save_profile', {
      ...{ kind: 'filament', name: 'Loop A', inherits: 'Loop B', settings: {} },
      ...{ revision: a.revision, reason: 'Test' },
    });
    await expect(call).rejects.toThrow('cannot inherit from itself');
  });

  test('slices with the commit in the job, not with a later change', async () => {
    const created = await createFilament('Changing PLA', { nozzle_temperature: '207' });
    const filament = 'Changing PLA';
    // The first job keeps the second waiting while the profile changes.
    await server.call('slice', { ...REQUEST, modelId });
    const { id, profileCommit } = await server.call('slice', { ...REQUEST, modelId, filament });
    const changed = await server.call('save_profile', {
      ...{ kind: 'filament', name: filament, revision: created.revision, reason: 'Hotter' },
      settings: { nozzle_temperature: '217' },
    });
    const temperature = async (jobId: string) =>
      (await server.call('get_job', { id: jobId })).result.nozzleTemperature.otherLayers;

    expect(profileCommit).toBe(created.revision);
    expect(await temperature(id)).toBe(207);
    const later = await server.call('slice', { ...REQUEST, modelId, filament });
    expect(later.profileCommit).toBe(changed.revision);
    expect(await temperature(later.id)).toBe(217);
  });

  test('imports profiles that were copied into the data volume', async () => {
    const file = join(dir, 'profiles/filament/Copied PLA.json');
    const profile = { from: 'User', inherits: PLA, version: '2.3.2.92', filament_cost: ['20'] };
    await Bun.write(file, JSON.stringify({ name: 'Copied PLA', ...profile }));
    const restarted = await connect(ORCA_HOME, dir);
    const saved = await restarted.call('get_profile', { kind: 'filament', name: 'Copied PLA' });
    expect(saved.settings.filament_cost).toEqual(['20']);
    expect(saved.revision).toBe((await gitLog('-1', '--format=%H')).trim());
  });
});
