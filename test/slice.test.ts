import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type SliceRequest, slice } from '../src/core/slice.ts';
import desktop from './fixtures/bracket.desktop.json';
import { toolpathSha256 } from './toolpath.ts';

const FIXTURES = join(import.meta.dir, 'fixtures');
const REQUEST: SliceRequest = {
  modelFile: join(FIXTURES, 'bracket.stl'),
  printer: 'Creality Ender-3 V3 KE 0.4 nozzle',
  process: '0.20mm Standard @Creality Ender3V3KE',
  filament: 'CR-PETG @Ender-3 V3 KE-all',
  plate: 'High Temp Plate',
};

let outputDir: string;
beforeAll(async () => {
  outputDir = await mkdtemp(join(tmpdir(), 'slice-test-'));
});
afterAll(() => rm(outputDir, { recursive: true, force: true }));

function run(changes: Partial<SliceRequest> = {}, orcaHome = Bun.env.ORCA_HOME ?? '/no-orca') {
  return slice(
    { ...REQUEST, ...changes },
    { orcaHome, profilesDir: join(FIXTURES, 'profiles'), outputDir },
  );
}

describe('request checks', () => {
  test('refuses an unknown plate', async () => {
    await expect(run({ plate: 'Glass' })).rejects.toThrow('Unknown plate "Glass"');
  });

  test.each(['', '../secret', 'a;b', '.hidden'])(
    'refuses the profile name "%s"',
    async (filament) => {
      await expect(run({ filament })).rejects.toThrow('not a valid profile name');
    },
  );

  test('refuses a missing model and other file types', async () => {
    await expect(run({ modelFile: '/none.stl' })).rejects.toThrow('no model');
    await expect(run({ modelFile: '/model.3mf' })).rejects.toThrow('must be an STL');
  });
});

// Needs the pinned Orca. `bun run test:orca` runs these in the container.
describe.skipIf(!Bun.env.ORCA_HOME)('with Orca', () => {
  test('gives the same result as desktop Orca', async () => {
    const result = await run();
    const { source: _, toolpathSha256: toolpath, printSeconds, ...values } = desktop;
    expect(result).toMatchObject(values);
    expect(Math.floor(result.printSeconds)).toBe(printSeconds);
    expect(toolpathSha256(await Bun.file(result.gcodeFile).text())).toBe(toolpath);
  });

  test('takes what a user profile leaves out from its parent', async () => {
    const result = await run({ filament: 'Test PETG' });
    // Own value, then two inherited ones.
    expect(result.nozzleTemperature).toEqual({ firstLayer: 230, otherLayers: 240 });
    expect(result.bedTemperature).toEqual(desktop.bedTemperature);
    expect(result.filamentMillimeters).toBe(desktop.filamentMillimeters);
  });

  test('fails when a parent or a profile does not exist', async () => {
    await expect(run({ filament: 'Test Orphan' })).rejects.toThrow(
      /can not resolve preset .*Test Orphan\.json/,
    );
    await expect(run({ filament: 'No Such Filament' })).rejects.toThrow(
      /can not resolve preset .*No Such Filament/,
    );
  });

  test('refuses a plate the filament does not support, and writes no G-code', async () => {
    await rm(join(outputDir, 'bracket.gcode'), { force: true });
    await expect(run({ plate: 'Engineering Plate' })).rejects.toThrow('does not support');
    expect(await readdir(outputDir)).toEqual([]);
  });

  test("passes on Orca's reason for a broken model", async () => {
    const modelFile = join(outputDir, 'broken.stl');
    await Bun.write(modelFile, 'not an STL');
    await expect(run({ modelFile })).rejects.toThrow('input model file');
  });
});
