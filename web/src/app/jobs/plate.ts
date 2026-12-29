import type { PlateObject, Rotation } from '../api/types';

export type Axis = keyof Rotation;
type Row = [number, number, number];

export const AXES: Axis[] = ['x', 'y', 'z'];

export function plainObject(modelId: string, name: string): PlateObject {
  return { modelId, name, copies: 1, rotation: { x: 0, y: 0, z: 0 }, scale: 1 };
}

/** The models in the address of a new job. Neither ids nor file names have a comma. */
export function objectsOf(models = '', names = ''): PlateObject[] {
  const all = names.split(',');
  return models.split(',').map((id, i) => plainObject(id, all[i] ?? ''));
}

/** One model as it is in its file. The server gives it to Orca untouched. */
export function isPlain(objects: PlateObject[]): boolean {
  const [first] = objects;
  return objects.length === 1 && sameObjects(objects, [plainObject(first.modelId, first.name)]);
}

export function sameObjects(a: PlateObject[], b: PlateObject[]): boolean {
  const values = ({ modelId, copies, rotation, scale }: PlateObject) =>
    [modelId, copies, rotation.x, rotation.y, rotation.z, scale].join();
  return a.length === b.length && a.every((object, i) => values(object) === values(b[i]));
}

/**
 * Turns what is already turned by another 90 degrees around an axis of the plate. Just adding them to one
 * angle would turn around an axis of the model, which looks random after the first turn.
 */
export function quarterTurn(rotation: Rotation, axis: Axis): Rotation {
  const [x, y, z] = matrix(rotation);
  const minus = (row: Row) => row.map((value) => -value) as Row;
  if (axis === 'x') return angles([x, minus(z), y]);
  if (axis === 'y') return angles([z, y, minus(x)]);
  return angles([minus(y), x, z]);
}

/** First x, then y, then z, around fixed axes. The server and the viewer do the same. */
function matrix(rotation: Rotation): [Row, Row, Row] {
  const [a, b, c] = AXES.map((axis) => (rotation[axis] * Math.PI) / 180);
  const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
  const [cc, sc] = [Math.cos(c), Math.sin(c)];
  return [
    [cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa],
    [sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa],
    [-sb, cb * sa, cb * ca],
  ];
}

function angles([x, y, z]: [Row, Row, Row]): Rotation {
  // Straight up or down, x and z turn around the same axis. Then x takes it all.
  const upright = Math.abs(z[0]) > 1 - 1e-9;
  return {
    x: degrees(upright ? Math.atan2(-y[2], y[1]) : Math.atan2(z[1], z[2])),
    y: degrees(Math.asin(Math.max(-1, Math.min(1, -z[0])))),
    z: degrees(upright ? 0 : Math.atan2(y[0], x[0])),
  };
}

function degrees(angle: number): number {
  const rounded = Math.round((angle * 180 * 100) / Math.PI) / 100;
  // Neither -0 nor -180.
  return rounded === -180 ? 180 : rounded + 0;
}
