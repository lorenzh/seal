import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { atSpeed, describeSettings, jobSettings } from '../src/core/job-settings.ts';
import { addPauses } from '../src/core/pauses.ts';
import { readSettings, textSetting } from '../src/orca/gcode.ts';
import { connect } from './client.ts';
import { FakePrinter } from './fake-printer.ts';

const layers = (...heights: number[]) =>
  heights.map((z) => `;LAYER_CHANGE\n;Z:${z}\nG1 Z${z}\nG1 X1 E1\n`).join('');

test('pauses between two layers, once for each place', () => {
  const gcode = `M83\n${layers(0.2, 0.4, 0.6, 0.8)}`;
  const { gcode: paused, pauses } = addPauses(gcode, [0.4, 0.5, 0.2], 'PAUSE');
  expect(pauses).toEqual([0.2, 0.4]);
  const stop = ';PAUSE_PRINT\nPAUSE\n';
  expect(paused).toBe(
    `M83\n${layers(0.2)}${stop}${layers(0.4)}${stop}${layers(0.6)}${layers(0.8)}`,
  );
  expect(paused.replaceAll(stop, '')).toBe(gcode);
});

test('finds the layers of Bambu Lab printers, which have other comments', () => {
  const layer = (z: number) => `; CHANGE_LAYER\n; Z_HEIGHT: ${z}\n; LAYER_HEIGHT: 0.2\nG1 X1\n`;
  const { gcode, pauses } = addPauses(layer(0.2) + layer(0.4) + layer(0.6), [0.4], 'M400 U1');
  expect(pauses).toEqual([0.4]);
  expect(gcode).toBe(`${layer(0.2)}${layer(0.4)};PAUSE_PRINT\nM400 U1\n${layer(0.6)}`);
});

test('pauses once where support has layers of its own', () => {
  const { gcode, pauses } = addPauses(layers(0.2, 0.4, 0.512941, 0.6), [0.4], 'M601');
  expect(pauses).toEqual([0.4]);
  expect(gcode).toBe(`${layers(0.2, 0.4)};PAUSE_PRINT\nM601\n${layers(0.512941, 0.6)}`);
});

test('refuses a pause that would never come, or come more than once', () => {
  const gcode = layers(0.2, 0.4, 0.6);
  for (const height of [0.1, 0.6, 9]) {
    expect(() => addPauses(gcode, [height], 'PAUSE')).toThrow('from 0.2 to 0.4 mm');
  }
  expect(() => addPauses(gcode, [0.2], ' ')).toThrow('no pause command');
  const oneByOne = layers(0.2, 0.4, 0.2, 0.4);
  expect(() => addPauses(oneByOne, [0.2], 'PAUSE')).toThrow('one after another');
});

test('reads a pause command of several lines', () => {
  const settings = readSettings('; CONFIG_BLOCK_START\n; machine_pause_gcode = M117 Hi\\nPAUSE\n');
  expect(textSetting(settings, 'machine_pause_gcode')).toBe('M117 Hi\nPAUSE');
  expect(textSetting(settings, 'other')).toBe('');
});

test('leaves out what changes nothing, and refuses what makes no sense', () => {
  expect(jobSettings({ settings: {}, speed: 100, pauses: [] })).toEqual({});
  expect(jobSettings({ speed: 80, pauses: [8, 2, 8] })).toEqual({ speed: 80, pauses: [2, 8] });
  expect(() => jobSettings({ speed: 0 })).toThrow('from 10 to 200');
  expect(() => jobSettings({ pauses: [0] })).toThrow('above 0 mm');
  expect(() => jobSettings({ pauses: Array.from({ length: 21 }, (_, i) => i + 1) })).toThrow('20');
});

test('scales speeds in mm/s and nothing else', () => {
  const profile = {
    outer_wall_speed: ['200'],
    support_speed: '150',
    gap_infill_speed: '50%',
    initial_layer_speed: ['50'],
  };
  expect(atSpeed(profile, 75)).toEqual({
    ...{ outer_wall_speed: ['150'], support_speed: '112.5', gap_infill_speed: '50%' },
  });
});

test('tells what differs in words', () => {
  expect(describeSettings({})).toEqual([]);
  expect(describeSettings({ speed: 80, settings: { sparse_infill_pattern: 'gyroid' } })).toEqual([
    'Only for this print: speed 80 %; sparse infill pattern gyroid.',
  ]);
});

const { ORCA_HOME = '' } = Bun.env;

describe.skipIf(!ORCA_HOME)('with Orca', () => {
  const PROCESS = '0.20mm Standard @Creality Ender3V3KE';
  const REQUEST = {
    ...{ printer: 'Creality Ender-3 V3 KE 0.4 nozzle', process: PROCESS },
    ...{ filament: 'CR-PETG @Ender-3 V3 KE-all', plate: 'High Temp Plate' },
  };
  let dir: string;
  let server: Awaited<ReturnType<typeof connect>>;
  let modelId: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'settings-test-'));
    server = await connect(ORCA_HOME, dir, () => new FakePrinter().connect());
    modelId = (await server.upload()).id;
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const run = async (changes: object) => {
    const { id } = await server.call('slice', { ...REQUEST, modelId, ...changes });
    const job = await server.call('get_job', { id });
    const gcode = job.gcodeUrl ? await (await server.request(job.gcodeUrl)).text() : '';
    return { job, gcode, used: gcode ? readSettings(gcode) : new Map<string, string>() };
  };

  test('changes one job and leaves the profile alone', async () => {
    const before = await server.call('get_profile', { kind: 'process', name: PROCESS });
    const { job, used } = await run({
      settings: {
        ...{ sparse_infill_pattern: 'gyroid', sparse_infill_density: '20%' },
        ...{ enable_support: '1', support_type: 'tree(auto)', inner_wall_speed: '123' },
      },
      speed: 50,
      pauses: [8.1],
    });
    expect(job).toMatchObject({
      status: 'done',
      request: { speed: 50, pauses: [8.1], settings: { sparse_infill_pattern: 'gyroid' } },
      result: { pauses: [8] },
    });
    const first = (key: string) => used.get(key)?.split(',')[0];
    expect(first('sparse_infill_pattern')).toBe('gyroid');
    expect(first('sparse_infill_density')).toBe('20%');
    expect(first('support_type')).toBe('tree(auto)');
    const profileSpeed = Number([before.settings.outer_wall_speed].flat()[0]);
    expect(Number(first('outer_wall_speed'))).toBe(profileSpeed / 2);
    expect(first('inner_wall_speed')).toBe('123');
    expect(first('initial_layer_speed')).toBe([before.settings.initial_layer_speed].flat()[0]);
    expect(await server.call('get_profile', { kind: 'process', name: PROCESS })).toEqual(before);

    const [listed] = (await server.call('list_jobs', {})).jobs;
    expect(listed.request).toEqual(job.request);
    expect(listed.calibration).toBeUndefined();
  });

  test('pauses once in the G-code and changes nothing else', async () => {
    const [plain, paused] = [await run({}), await run({ pauses: [8] })];
    const stop = ';PAUSE_PRINT\nPAUSE\n';
    expect(paused.gcode.split(stop)).toHaveLength(2);
    expect(paused.gcode.split(stop)[1]).toStartWith(';LAYER_CHANGE\n;Z:8.2\n');
    const moves = (gcode: string) => gcode.match(/^(G|M|PAUSE).*$/gm)?.join('\n');
    expect(moves(paused.gcode.replace(stop, ''))).toBe(moves(plain.gcode));
    expect(plain.job.result.pauses).toBeUndefined();
    expect(plain.job.request).toEqual({ ...REQUEST, modelId });
  });

  test('says why it cannot do something', async () => {
    const refused = (changes: object, why: string) => expect(run(changes)).rejects.toThrow(why);
    await refused({ settings: { sparse_infill_pattern: 'spaghetti' } }, 'sparse_infill_pattern');
    await refused({ settings: { no_such_thing: '1' } }, 'no setting "no_such_thing"');
    await refused({ settings: { nozzle_temperature: '300' } }, 'not a process setting');
    await refused({ settings: { inherits: 'x' } }, 'not a setting');
    const { job } = await run({ pauses: [900] });
    expect(job).toMatchObject({ status: 'failed', error: expect.stringContaining('900 mm') });
  });
});
