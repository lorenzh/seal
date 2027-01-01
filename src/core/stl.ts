import { RequestError } from './request-error.ts';

type Point = [number, number, number];
type Triangle = [Point, Point, Point];

const HEADER_BYTES = 84;
const TRIANGLE_BYTES = 50;

/** The corners of all triangles of a binary or text STL, one number after the other. */
export function stlPoints(stl: Uint8Array): Float32Array {
  const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
  const count = stl.byteLength < HEADER_BYTES ? -1 : view.getUint32(80, true);
  if (stl.byteLength === HEADER_BYTES + count * TRIANGLE_BYTES) {
    const points = new Float32Array(count * 9);
    for (let i = 0; i < points.length; i++) {
      const at = HEADER_BYTES + Math.floor(i / 9) * TRIANGLE_BYTES + 12 + (i % 9) * 4;
      points[i] = view.getFloat32(at, true);
    }
    return points;
  }
  const text = new TextDecoder().decode(stl);
  const points: number[] = [];
  // One after the other, because all of them at once take many times the memory of the file.
  for (const [, x, y, z] of text.matchAll(/\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) {
    points.push(Number(x), Number(y), Number(z));
  }
  if (!/^\s*solid/.test(text) || points.length % 9 !== 0) {
    throw new RequestError('The model is not an STL file');
  }
  return Float32Array.from(points);
}

/** Writes corners as a binary STL. The normals stay 0, slicers take them from the order of the corners. */
export function writeStl(points: Float32Array): Uint8Array<ArrayBuffer> {
  const count = points.length / 9;
  const bytes = new Uint8Array(HEADER_BYTES + count * TRIANGLE_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint32(80, count, true);
  points.forEach((value, i) => {
    const at = HEADER_BYTES + Math.floor(i / 9) * TRIANGLE_BYTES + 12 + (i % 9) * 4;
    view.setFloat32(at, value, true);
  });
  return bytes;
}

/** The triangles of a model, with the few operations that calibration prints need. */
export class Mesh {
  constructor(readonly triangles: Triangle[]) {}

  /** Reads a binary STL. */
  static read(bytes: Uint8Array): Mesh {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = bytes.byteLength < HEADER_BYTES ? -1 : view.getUint32(80, true);
    if (bytes.byteLength !== HEADER_BYTES + count * TRIANGLE_BYTES) {
      throw new Error('This is not a binary STL');
    }
    const point = (at: number): Point => [
      view.getFloat32(at, true),
      view.getFloat32(at + 4, true),
      view.getFloat32(at + 8, true),
    ];
    return new Mesh(
      Array.from({ length: count }, (_, i): Triangle => {
        const at = HEADER_BYTES + i * TRIANGLE_BYTES + 12;
        return [point(at), point(at + 12), point(at + 24)];
      }),
    );
  }

  write(): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(HEADER_BYTES + this.triangles.length * TRIANGLE_BYTES);
    const view = new DataView(bytes.buffer);
    view.setUint32(80, this.triangles.length, true);
    this.triangles.forEach((triangle, i) => {
      const [a, b, c] = triangle;
      const at = HEADER_BYTES + i * TRIANGLE_BYTES;
      [normal(a, b, c), a, b, c].flat().forEach((value, k) => {
        view.setFloat32(at + k * 4, value, true);
      });
    });
    return bytes;
  }

  bounds(): { min: Point; max: Point } {
    const min: Point = [Infinity, Infinity, Infinity];
    const max: Point = [-Infinity, -Infinity, -Infinity];
    for (const point of this.triangles.flat()) {
      for (const axis of [0, 1, 2] as const) {
        min[axis] = Math.min(min[axis], point[axis]);
        max[axis] = Math.max(max[axis], point[axis]);
      }
    }
    return { min, max };
  }

  /** Moves the model so that its middle is at x and y, and its lowest point on the plate. */
  placedAt(x: number, y: number): Mesh {
    const { min, max } = this.bounds();
    const by: Point = [x - (min[0] + max[0]) / 2, y - (min[1] + max[1]) / 2, -min[2]];
    const move = (p: Point): Point => [p[0] + by[0], p[1] + by[1], p[2] + by[2]];
    return new Mesh(this.triangles.map(([a, b, c]) => [move(a), move(b), move(c)]));
  }

  /**
   * Keeps what is between two heights. The cuts stay open: a slicer looks at one height at a time and
   * finds closed outlines everywhere in between.
   */
  between(bottom: number, top: number): Mesh {
    const above = this.triangles.flatMap((triangle) => clip(triangle, (p) => p[2] - bottom));
    return new Mesh(above.flatMap((triangle) => clip(triangle, (p) => top - p[2])));
  }

  static join(meshes: Mesh[]): Mesh {
    return new Mesh(meshes.flatMap((mesh) => mesh.triangles));
  }
}

/** The part of a triangle where `inside` is not negative. */
function clip(triangle: Triangle, inside: (point: Point) => number): Triangle[] {
  const kept: Point[] = [];
  triangle.forEach((from, i) => {
    const to = triangle[(i + 1) % 3] as Point;
    const [a, b] = [inside(from), inside(to)];
    if (a >= 0) kept.push(from);
    if (a * b < 0) {
      const share = a / (a - b);
      kept.push([0, 1, 2].map((k) => mix(from, to, k, share)) as Point);
    }
  });
  const [first, second, third, fourth] = kept;
  if (!first || !second || !third) return [];
  const triangles: Triangle[] = [[first, second, third]];
  if (fourth) triangles.push([first, third, fourth]);
  return triangles;
}

function mix(from: Point, to: Point, axis: number, share: number): number {
  const [a, b] = [from[axis] as number, to[axis] as number];
  return a + (b - a) * share;
}

function normal(a: Point, b: Point, c: Point): Point {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const cross: Point = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const length = Math.hypot(...cross) || 1;
  return [cross[0] / length, cross[1] / length, cross[2] / length];
}
