import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CalibrationTest, planTest } from '../src/core/calibration-tests.ts';
import { slice } from '../src/core/slice.ts';
import { readWithOrca } from '../src/orca/cli.ts';
import { OrcaDataDir, type ProfileKind } from '../src/orca/data-dir.ts';

const { ORCA_HOME = '' } = Bun.env;
const CHOICE = {
  printer: 'Creality Ender-3 V3 KE 0.4 nozzle',
  process: '0.20mm Standard @Creality Ender3V3KE',
  filament: 'CR-PLA @Ender-3 V3 KE-all',
  plate: 'Textured PEI Plate',
} as const;

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'calibration-prints-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function read(kind: ProfileKind, name: string) {
  await using dataDir = await OrcaDataDir.create(ORCA_HOME, dir);
  return await readWithOrca(ORCA_HOME, dataDir.path, kind, await dataDir.profileFile(kind, name));
}

async function print(test: CalibrationTest) {
  const plan = await planTest(
    test,
    join(ORCA_HOME, 'calibration'),
    await read('machine', CHOICE.printer),
    await read('filament', CHOICE.filament),
  );
  const modelFile = join(dir, `${test}.stl`);
  await Bun.write(modelFile, plan.model.write());
  const result = await slice(
    { ...CHOICE, modelFile, setup: plan.setup },
    { orcaHome: ORCA_HOME, profilesDir: dir, outputDir: join(dir, test) },
  );
  return { plan, result, gcode: await Bun.file(result.gcodeFile).text() };
}

/** The value a command sets last in every layer, by the height of the layer. */
function byHeight(gcode: string, command: RegExp): Map<number, number> {
  const values = new Map<number, number>();
  let height = 0;
  for (const line of gcode.slice(gcode.indexOf(';LAYER_CHANGE')).split('\n')) {
    if (line.startsWith(';Z:')) height = Number(line.slice(3));
    const value = command.exec(line)?.[1];
    if (value !== undefined && !line.includes('Turn-off')) values.set(height, Number(value));
  }
  return values;
}

describe.skipIf(!ORCA_HOME)('calibration prints', () => {
  test('the temperature falls by 5 degrees with every block', async () => {
    const { plan, result, gcode } = await print('temperature');
    expect(plan.scale).toMatchObject({ kind: 'samples' });
    const samples = plan.scale.kind === 'samples' ? plan.scale.samples : [];
    expect(samples.map(({ value }) => value)).toEqual([
      240, 235, 230, 225, 220, 215, 210, 205, 200, 195, 190,
    ]);

    expect(gcode).not.toContain(';TYPE:Brim');
    const temperatures = byHeight(gcode, /^M104 S(\d+)/);
    expect(Math.max(...temperatures.keys())).toBeCloseTo(110, 0);
    for (const [height, value] of temperatures) {
      expect([height, value]).toEqual([height, 240 - 5 * Math.floor((height - 0.05) / 10)]);
    }
    expect(result.nozzleTemperature).toEqual({ firstLayer: 240, otherLayers: 240 });
  }, 120_000);

  test('pressure advance grows by 0.002 with every millimeter', async () => {
    const { gcode } = await print('pressure_advance');
    expect(gcode).not.toContain(';TYPE:Brim');
    const values = byHeight(gcode, /^SET_PRESSURE_ADVANCE ADVANCE=([\d.]+)/);
    expect(values.get(0.2)).toBe(0);
    expect(values.get(25.6)).toBeCloseTo(0.05, 5);
    expect(Math.max(...values.values())).toBeCloseTo(0.1, 5);
  }, 120_000);

  test('every flow pad gets its own flow at its own place', async () => {
    const { plan, gcode } = await print('flow');
    const samples = plan.scale.kind === 'samples' ? plan.scale.samples : [];
    expect(samples.map(({ value }) => value)).toEqual([
      0.9, 0.91, 0.92, 0.93, 0.94, 0.95, 0.96, 0.97, 0.98, 0.99, 1,
    ]);

    // Plastic per millimeter on the top surface, by the column and row of the pad.
    const used = new Map<string, { plastic: number; path: number }>();
    let [x, y, top] = [0, 0, false];
    for (const line of gcode.split('\n')) {
      if (line.startsWith(';TYPE:')) top = line === ';TYPE:Top surface';
      if (!/^G1 .*[XY]/.test(line)) continue;
      const [toX = x, toY = y, e] = ['X', 'Y', 'E'].map((axis) => {
        const value = new RegExp(` ${axis}(-?[\\d.]+)`).exec(line)?.[1];
        return value === undefined ? undefined : Number(value);
      });
      if (top && e !== undefined && e > 0) {
        const pad = `${Math.floor((toX - 40) / 35)},${Math.floor((162.5 - toY) / 35)}`;
        const sum = used.get(pad) ?? { plastic: 0, path: 0 };
        sum.plastic += e;
        sum.path += Math.hypot(toX - x, toY - y);
        used.set(pad, sum);
      }
      [x, y] = [toX, toY];
    }
    const flow = Array.from({ length: 11 }, (_, i) => {
      const { plastic, path } = used.get(`${i % 4},${Math.floor(i / 4)}`) ?? {
        plastic: 0,
        path: 1,
      };
      return plastic / path;
    });
    const middle = flow[5] ?? 0;
    flow.forEach((value, i) => {
      expect(value / middle).toBeCloseTo((0.9 + i / 100) / 0.95, 2);
    });
    expect(used.size).toBe(11);
  }, 120_000);
});
