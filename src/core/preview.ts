import { deflateSync } from 'node:zlib';
import { RequestError } from './request-error.ts';

type Vector = [number, number, number];

const SIZE = 144;
/** Every pixel is the average of this many by this many samples, for smooth edges. */
const SAMPLES = 2;
const HEADER_BYTES = 84;
const TRIANGLE_BYTES = 50;

// The same direction as the start of the layer preview: from the front left, a little from above.
const TO_CAMERA = unit([-0.55, -0.95, 0.75]);
const RIGHT = unit([-TO_CAMERA[1], TO_CAMERA[0], 0]);
const UP = cross(TO_CAMERA, RIGHT);

/**
 * Draws a model as a small PNG in shades of grey on a transparent background. The page gives it the
 * colour of the filament.
 */
export function drawPreview(stl: Uint8Array): Uint8Array<ArrayBuffer> {
  const points = readPoints(stl);
  const count = points.length / 3;

  // Turn every point into the picture: x to the right, y down, depth towards the camera.
  const seen = new Float32Array(points.length);
  const min: Vector = [Infinity, Infinity, Infinity];
  const max: Vector = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const point = pointAt(points, i);
    [dot(point, RIGHT), -dot(point, UP), dot(point, TO_CAMERA)].forEach((value, axis) => {
      seen[i * 3 + axis] = value;
      min[axis as 0] = Math.min(min[axis as 0], value);
      max[axis as 0] = Math.max(max[axis as 0], value);
    });
  }
  const side = SIZE * SAMPLES;
  const extent = Math.max(max[0] - min[0], max[1] - min[1]);
  if (!(extent > 0 && extent < Infinity)) throw new RequestError('The model has no shape to show');
  const scale = (side - 2 * SAMPLES) / extent;
  for (let i = 0; i < count; i++) {
    for (const axis of [0, 1] as const) {
      const middle = (min[axis] + max[axis]) / 2;
      seen[i * 3 + axis] = ((seen[i * 3 + axis] as number) - middle) * scale + side / 2;
    }
  }

  const depths = new Float32Array(side * side).fill(-Infinity);
  const shades = new Uint8Array(side * side);
  for (let i = 0; i < count; i += 3) {
    const shade = shadeOf(pointAt(points, i), pointAt(points, i + 1), pointAt(points, i + 2));
    const corners = [pointAt(seen, i), pointAt(seen, i + 1), pointAt(seen, i + 2)] as const;
    fill(corners, shade, side, depths, shades);
  }
  return png(shades, depths, side);
}

/** Nine numbers per triangle. */
function readPoints(stl: Uint8Array): Float32Array {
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
  const points = [...text.matchAll(/\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap((found) =>
    found.slice(1).map(Number),
  );
  if (!/^\s*solid/.test(text) || points.length % 9 !== 0) {
    throw new RequestError('The model is not an STL file');
  }
  return Float32Array.from(points);
}

/** From 0 to 255. Light comes from the camera and from above, so every face stays visible. */
function shadeOf(a: Vector, b: Vector, c: Vector): number {
  const normal = unit(cross(minus(b, a), minus(c, a)));
  // Some models have faces that are turned the wrong way. What is seen is always lit.
  const front = dot(normal, TO_CAMERA) < 0 ? -1 : 1;
  const [x, , z] = normal;
  return Math.round(255 * Math.min(1, 0.68 + 0.3 * z * front - 0.16 * x * front));
}

function fill(
  [a, b, c]: readonly [Vector, Vector, Vector],
  shade: number,
  side: number,
  depths: Float32Array,
  shades: Uint8Array,
): void {
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (!area) return;
  const from = (axis: 0 | 1) => Math.max(0, Math.floor(Math.min(a[axis], b[axis], c[axis])));
  const to = (axis: 0 | 1) => Math.min(side - 1, Math.ceil(Math.max(a[axis], b[axis], c[axis])));
  const [left, right, bottom] = [from(0), to(0), to(1)];
  for (let y = from(1); y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const [px, py] = [x + 0.5, y + 0.5];
      const ofB = ((px - a[0]) * (c[1] - a[1]) - (py - a[1]) * (c[0] - a[0])) / area;
      const ofC = ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) / area;
      if (ofB < 0 || ofC < 0 || ofB + ofC > 1) continue;
      const depth = a[2] + ofB * (b[2] - a[2]) + ofC * (c[2] - a[2]);
      const at = y * side + x;
      if (depth <= (depths[at] as number)) continue;
      depths[at] = depth;
      shades[at] = shade;
    }
  }
}

function png(shades: Uint8Array, depths: Float32Array, side: number): Uint8Array<ArrayBuffer> {
  // One byte for the filter, then grey and alpha for every pixel.
  const lineBytes = 1 + SIZE * 2;
  const lines = new Uint8Array(SIZE * lineBytes);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let [sum, hits] = [0, 0];
      for (let i = 0; i < SAMPLES * SAMPLES; i++) {
        const row = y * SAMPLES + Math.floor(i / SAMPLES);
        const at = row * side + x * SAMPLES + (i % SAMPLES);
        if (depths[at] === -Infinity) continue;
        sum += shades[at] as number;
        hits++;
      }
      const at = y * lineBytes + 1 + x * 2;
      lines[at] = hits ? Math.round(sum / hits) : 0;
      lines[at + 1] = Math.round((255 * hits) / (SAMPLES * SAMPLES));
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header.set([8, 4], 8);
  return Uint8Array.from(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(lines)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

function chunk(type: string, content: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), content]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(content.length);
  sum.writeUInt32BE(Bun.hash.crc32(body));
  return Buffer.concat([length, body, sum]);
}

function pointAt(points: Float32Array, i: number): Vector {
  return [points[i * 3] as number, points[i * 3 + 1] as number, points[i * 3 + 2] as number];
}

function minus(a: Vector, b: Vector): Vector {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vector, b: Vector): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vector, b: Vector): Vector {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unit(a: Vector): Vector {
  const length = Math.hypot(...a) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
}
