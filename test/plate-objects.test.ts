import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkObjects,
  isPlain,
  plateName,
  plateObject,
  turnAndScale,
} from '../src/core/plate-objects.ts';
import { type SliceObject, slice } from '../src/core/slice.ts';
import { stlPoints, writeStl } from '../src/core/stl.ts';

const FIXTURE = join(import.meta.dir, 'fixtures/bracket.stl');
const NONE = { x: 0, y: 0, z: 0 };

/** One triangle with its corners at 1 on x, 2 on y and 3 on z, 5 above the plate. */
const CORNERS = writeStl(Float32Array.from([1, 0, 5, 0, 2, 5, 0, 0, 8]));
const corners = (stl: Uint8Array) => [...stlPoints(stl)].map((value) => value + 0);

function size(stl: Uint8Array): number[] {
  const points = stlPoints(stl);
  return [0, 1, 2].map((axis) => {
    const values = points.filter((_, i) => i % 3 === axis);
    return Math.max(...values) - Math.min(...values);
  });
}

test('turns around x, then y, then z, and puts the model on the plate', () => {
  const turned = (rotation: object, scale = 1) =>
    corners(turnAndScale(CORNERS, { rotation: { ...NONE, ...rotation }, scale }));
  expect(turned({})).toEqual([1, 0, 0, 0, 2, 0, 0, 0, 3]);
  expect(turned({ z: 90 })).toEqual([0, 1, 0, -2, 0, 0, 0, 0, 3]);
  expect(turned({ x: 90 })).toEqual([1, -5, 0, 0, -5, 2, 0, -8, 0]);
  expect(turned({ y: 90 })).toEqual([5, 0, 0, 5, 2, 1, 8, 0, 1]);
  // Another order would give another result.
  expect(turned({ x: 90, z: 90 })).toEqual([5, 1, 0, 5, 0, 2, 8, 0, 0]);
  expect(turned({ x: -270, z: 450 })).toEqual(turned({ x: 90, z: 90 }));
  expect(turned({}, 2)).toEqual([2, 0, 0, 0, 4, 0, 0, 0, 6]);
});

test('reads a text STL too', () => {
  const text = `solid a
    facet normal 0 0 1 outer loop vertex 1 0 5 vertex 0 2 5 vertex 0 0 8 endloop endfacet endsolid a`;
  const stl = turnAndScale(new TextEncoder().encode(text), { rotation: NONE, scale: 1 });
  expect(corners(stl)).toEqual([1, 0, 0, 0, 2, 0, 0, 0, 3]);
  const broken = new TextEncoder().encode('not an STL');
  expect(() => turnAndScale(broken, { rotation: NONE, scale: 1 })).toThrow('not an STL');
});

test('names what is on the plate, and refuses too much', () => {
  const a = plateObject({ modelId: 'a' }, 'a.STL');
  const three = plateObject({ modelId: 'b', copies: 3 }, 'b.stl');
  expect([[a], [three], [a, three], [three, a]].map(plateName)).toEqual([
    ...['a.STL', 'b x3.stl', 'a and 3 more.stl', 'b and 3 more.stl'],
  ]);
  const turned = plateObject({ modelId: 'a', rotation: { z: 45 } }, 'a.stl');
  expect([[a], [three], [a, a], [turned]].map(isPlain)).toEqual([true, false, false, false]);
  expect(() => checkObjects([])).toThrow('Choose a model');
  expect(() => checkObjects(Array(34).fill(three))).toThrow('More than 100');
  expect(() => plateObject({ modelId: 'a', copies: 0 }, 'a')).toThrow('one copy');
  expect(() => plateObject({ modelId: 'a', scale: 0 }, 'a')).toThrow('scale');
});

describe.skipIf(!Bun.env.ORCA_HOME)('with Orca', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'plate-test-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const run = async (objects: Partial<SliceObject>[]) => {
    const result = await slice(
      {
        ...{ modelFile: FIXTURE, name: 'plate.stl', plate: 'High Temp Plate' },
        printer: 'Creality Ender-3 V3 KE 0.4 nozzle',
        process: '0.20mm Standard @Creality Ender3V3KE',
        filament: 'CR-PETG @Ender-3 V3 KE-all',
        objects: objects.map((object) => ({
          ...{ file: FIXTURE, copies: 1, rotation: NONE, scale: 1, ...object },
        })),
      },
      { orcaHome: Bun.env.ORCA_HOME ?? '', profilesDir: dir, outputDir: dir },
    );
    const gcode = await Bun.file(result.gcodeFile).text();
    const pieces = new Set(gcode.match(/^; printing object .*$/gm)).size;
    const heights = [...gcode.matchAll(/^;Z:(.+)$/gm)].map((found) => Number(found[1]));
    return { ...result, pieces, height: Math.max(...heights) };
  };

  test('prints every piece, turned and scaled', async () => {
    const [, depth, height] = size(await Bun.file(FIXTURE).bytes()) as [number, number, number];
    const one = await run([{}]);
    expect(one).toMatchObject({ gcodeFile: join(dir, 'plate.gcode'), pieces: 1 });
    expect(one.height).toBeCloseTo(height, 0);

    const several = await run([{ copies: 2 }, { rotation: { ...NONE, x: 90 } }]);
    expect(several.pieces).toBe(3);
    expect(several.height).toBeCloseTo(Math.max(depth, height), 0);
    expect(several.filamentGrams).toBeGreaterThan(one.filamentGrams * 2.5);

    const large = await run([{ scale: 2 }]);
    expect(large.height).toBeCloseTo(height * 2, 0);
    expect(large.modelSha256).toBe(one.modelSha256);
  }, 120_000);

  test('refuses what does not fit on one plate', async () => {
    await expect(run([{ copies: 90 }])).rejects.toThrow('does not fit on one plate');
    await expect(run([{ copies: 2 }, { scale: 20 }])).rejects.toThrow('boundary');
  }, 120_000);
});
