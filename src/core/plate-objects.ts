import { RequestError } from './request-error.ts';
import { stlPoints, writeStl } from './stl.ts';

/** Degrees around fixed axes, first x, then y, then z. */
export type Rotation = { x: number; y: number; z: number };

/** One model on the plate, turned and scaled, once or several times. */
export type PlateObject = {
  modelId: string;
  /** The file name, to show it. */
  name: string;
  copies: number;
  rotation: Rotation;
  /** 1 is the size of the file. */
  scale: number;
};

export type ObjectChoice = {
  modelId: string;
  copies?: number;
  rotation?: Partial<Rotation>;
  scale?: number;
};

const MOST_PIECES = 100;
const [SMALLEST_SCALE, LARGEST_SCALE] = [0.01, 1000];

export function plateObject(choice: ObjectChoice, name: string): PlateObject {
  const { modelId, copies = 1, scale = 1 } = choice;
  const { x = 0, y = 0, z = 0 } = choice.rotation ?? {};
  if (!Number.isInteger(copies) || copies < 1) throw new RequestError('Give at least one copy');
  if (!(scale >= SMALLEST_SCALE && scale <= LARGEST_SCALE)) {
    throw new RequestError(`The scale goes from ${SMALLEST_SCALE} to ${LARGEST_SCALE}`);
  }
  if (![x, y, z].every(Number.isFinite)) throw new RequestError('A rotation is in degrees');
  return { modelId, name, copies, rotation: { x, y, z }, scale };
}

export function checkObjects(objects: PlateObject[]): void {
  if (objects.length === 0) throw new RequestError('Choose a model');
  if (pieces(objects) > MOST_PIECES) {
    throw new RequestError(`More than ${MOST_PIECES} pieces do not go on one plate`);
  }
}

export function isTurnedOrScaled({ rotation, scale }: Pick<PlateObject, 'rotation' | 'scale'>) {
  return scale !== 1 || rotation.x !== 0 || rotation.y !== 0 || rotation.z !== 0;
}

/** One model as it is in its file. Orca gets such a file untouched. */
export function isPlain(objects: PlateObject[]): boolean {
  const [first, ...others] = objects;
  return !!first && others.length === 0 && first.copies === 1 && !isTurnedOrScaled(first);
}

/** A file name for all of it, like "bracket x3.stl" or "bracket and 2 more.stl". */
export function plateName(objects: PlateObject[]): string {
  const [first] = objects;
  const count = pieces(objects);
  if (!first || count === 1) return first?.name ?? '';
  const title = first.name.replace(/\.stl$/i, '');
  return objects.length === 1 ? `${title} x${count}.stl` : `${title} and ${count - 1} more.stl`;
}

/** Turns and scales a model, and puts it on the plate again. */
export function turnAndScale(
  stl: Uint8Array,
  { rotation, scale }: Pick<PlateObject, 'rotation' | 'scale'>,
): Uint8Array<ArrayBuffer> {
  const points = stlPoints(stl);
  const [a, b, c] = [rotation.x, rotation.y, rotation.z].map((degrees) => cosSin(degrees)) as [
    [number, number],
    [number, number],
    [number, number],
  ];
  let lowest = Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const [x0, y0, z0] = [points[i] as number, points[i + 1] as number, points[i + 2] as number];
    const [y1, z1] = [y0 * a[0] - z0 * a[1], y0 * a[1] + z0 * a[0]];
    const [x2, z2] = [x0 * b[0] + z1 * b[1], z1 * b[0] - x0 * b[1]];
    points[i] = (x2 * c[0] - y1 * c[1]) * scale;
    points[i + 1] = (x2 * c[1] + y1 * c[0]) * scale;
    points[i + 2] = z2 * scale;
    lowest = Math.min(lowest, points[i + 2] as number);
  }
  for (let i = 2; i < points.length; i += 3) points[i] = (points[i] as number) - lowest;
  return writeStl(points);
}

/** Exact for quarter turns, so that a flat side stays flat. */
function cosSin(degrees: number): [number, number] {
  const quarter = (((degrees / 90) % 4) + 4) % 4;
  if (Number.isInteger(quarter)) {
    return [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ][quarter] as [number, number];
  }
  const angle = (degrees * Math.PI) / 180;
  return [Math.cos(angle), Math.sin(angle)];
}

function pieces(objects: PlateObject[]): number {
  return objects.reduce((sum, { copies }) => sum + copies, 0);
}
