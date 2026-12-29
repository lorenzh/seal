import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { type SliceRequest, slice } from '../src/core/slice.ts';
import { bambuPackage } from '../src/orca/gcode.ts';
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

  test('slices for printers of other vendors', async () => {
    const result = await run({
      ...{ printer: 'Prusa MK4S 0.4 nozzle', process: '0.20mm SPEED @MK4S 0.4' },
      ...{ filament: 'Generic PLA @Prusa MK4S', plate: 'Textured PEI Plate' },
    });
    expect(result.layerHeight).toBe(0.2);
    expect(await Bun.file(result.gcodeFile).text()).toContain('printable_area = 0x0,250x0');
    expect(await Bun.file(bambuPackage(result.gcodeFile)).exists()).toBe(false);
  });

  test('packs the G-code for Bambu Lab printers, with the pauses in it', async () => {
    const result = await run({
      ...{ printer: 'Bambu Lab A1 0.4 nozzle', process: '0.20mm Standard @BBL A1' },
      ...{ filament: 'Bambu PLA Basic @BBL A1', plate: 'Textured PEI Plate' },
      ...{ forBambu: true, pauses: [1] },
    });
    expect(result.pauses).toEqual([1]);
    const gcode = await Bun.file(result.gcodeFile).text();
    expect(gcode).toContain(';PAUSE_PRINT\nM400 U1\n; CHANGE_LAYER');
    const files = unzipSync(await Bun.file(bambuPackage(result.gcodeFile)).bytes());
    const read = (name: string) => new TextDecoder().decode(files[name]);
    expect(read('Metadata/plate_1.gcode')).toBe(gcode);
    expect(read('Metadata/plate_1.gcode.md5').toLowerCase()).toBe(
      new Bun.CryptoHasher('md5').update(gcode).digest('hex'),
    );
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
    for (const file of await readdir(outputDir)) await rm(join(outputDir, file));
    await expect(run({ plate: 'Engineering Plate' })).rejects.toThrow('does not support');
    expect(await readdir(outputDir)).toEqual([]);
  });

  test("passes on Orca's reason for a broken model", async () => {
    const modelFile = join(outputDir, 'broken.stl');
    await Bun.write(modelFile, 'not an STL');
    await expect(run({ modelFile })).rejects.toThrow('input model file');
  });
});
