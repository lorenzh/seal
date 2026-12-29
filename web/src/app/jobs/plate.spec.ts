import type { Rotation } from '../api/types';
import { isPlain, objectsOf, plainObject, quarterTurn, sameObjects } from './plate';

const NONE = { x: 0, y: 0, z: 0 };
/** Turns a point the way the server does. */
function turned([x, y, z]: number[], rotation: Rotation): number[] {
  const [a, b, c] = [rotation.x, rotation.y, rotation.z].map((d) => (d * Math.PI) / 180);
  [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
  [x, z] = [x * Math.cos(b) + z * Math.sin(b), z * Math.cos(b) - x * Math.sin(b)];
  [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
  return [x, y, z];
}
const QUARTER = {
  x: ([x, y, z]: number[]) => [x, -z, y],
  y: ([x, y, z]: number[]) => [z, y, -x],
  z: ([x, y, z]: number[]) => [-y, x, z],
};

it.each([
  NONE,
  { x: 90, y: 0, z: 0 },
  { x: 0, y: 90, z: 0 },
  { x: 0, y: -90, z: 90 },
  { x: 30, y: 45, z: -60 },
  { x: 90, y: 90, z: 45 },
])('turns %o by another 90 degrees around each axis of the plate', (rotation) => {
  for (const axis of ['x', 'y', 'z'] as const) {
    const expected = QUARTER[axis](turned([1, 2, 3], rotation));
    const result = turned([1, 2, 3], quarterTurn(rotation, axis));
    for (const i of [0, 1, 2]) expect(result[i]).toBeCloseTo(expected[i], 2);
  }
});

it('comes back after four turns, with plain numbers', () => {
  for (const axis of ['x', 'y', 'z'] as const) {
    let rotation: Rotation = NONE;
    for (let i = 0; i < 4; i++) rotation = quarterTurn(rotation, axis);
    expect(rotation).toEqual(NONE);
  }
  expect(quarterTurn(NONE, 'x')).toEqual({ x: 90, y: 0, z: 0 });
  expect(quarterTurn({ x: 90, y: 0, z: 0 }, 'x')).toEqual({ x: 180, y: 0, z: 0 });
});

it('knows one untouched model from everything else', () => {
  const part = plainObject('m', 'part.stl');
  expect(isPlain([part])).toBe(true);
  for (const other of [
    [part, part],
    [{ ...part, copies: 2 }],
    [{ ...part, scale: 1.01 }],
    [{ ...part, rotation: { ...NONE, z: 90 } }],
  ]) {
    expect(isPlain(other)).toBe(false);
  }
  expect(sameObjects([part, plainObject('n', '')], [plainObject('n', ''), part])).toBe(false);
});

it('reads the models of a new job from its address', () => {
  expect(objectsOf('a,b', 'x.stl,y.stl')).toEqual([
    plainObject('a', 'x.stl'),
    plainObject('b', 'y.stl'),
  ]);
  expect(objectsOf('a', undefined)).toEqual([plainObject('a', '')]);
});
