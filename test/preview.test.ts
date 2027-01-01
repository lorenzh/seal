import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { Models } from '../src/core/models.ts';
import { drawPreview } from '../src/core/preview.ts';
import { Mesh } from '../src/core/stl.ts';
import { FIXTURES } from './client.ts';

const SIZE = 144;

/** Grey and alpha of one pixel. */
function pixels(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset);
  expect([view.getUint32(16), view.getUint32(20)]).toEqual([SIZE, SIZE]);
  // The signature and the header chunk take 33 bytes, then comes the only data chunk.
  const lines = inflateSync(png.subarray(41, 41 + view.getUint32(33)));
  return (x: number, y: number) => {
    const at = y * (1 + SIZE * 2) + 1 + x * 2;
    return { grey: lines[at] as number, alpha: lines[at + 1] as number };
  };
}

test('draws a text STL in the middle of a transparent picture', async () => {
  const at = pixels(drawPreview(await Bun.file(join(FIXTURES, 'bracket.stl')).bytes()));
  expect(at(0, 0).alpha).toBe(0);
  expect(at(SIZE / 2, SIZE / 2).alpha).toBe(255);
});

test('shows what is in front, whatever the order of the triangles', () => {
  // A level plate, and behind it, seen from the camera, an upright wall.
  const plate: Mesh['triangles'] = [
    [
      [0, 0, 10],
      [10, 0, 10],
      [10, 10, 10],
    ],
    [
      [0, 0, 10],
      [10, 10, 10],
      [0, 10, 10],
    ],
  ];
  const wall: Mesh['triangles'] = plate.map(
    (triangle) => triangle.map(([x, y]) => [x + 3, 10, y]) as Mesh['triangles'][number],
  );
  const draw = (triangles: Mesh['triangles']) => drawPreview(new Mesh(triangles).write());
  expect(draw([...plate, ...wall])).toEqual(draw([...wall, ...plate]));
  expect(draw(plate)).not.toEqual(draw([...plate, ...wall]));
});

test('refuses what is not a model', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  expect(() => drawPreview(bytes('x'))).toThrow('not an STL file');
  expect(() => drawPreview(bytes('solid empty\nendsolid'))).toThrow('no shape');
  expect(() => drawPreview(bytes('solid a\nvertex 0 0 nothing'))).toThrow('not an STL file');
});

test('answers meanwhile, and gives up on a model that takes too long', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'preview-'));
  try {
    // Every triangle covers the whole picture.
    const layers = Array.from({ length: 20_000 }, (_, i): Mesh['triangles'][number] => [
      [0, 0, i / 1e4],
      [100, 0, i / 1e4],
      [50, 100, i / 1e4],
    ]);
    const models = new Models(dir, 300);
    const { id: slow } = await models.add('slow.stl', new Mesh(layers).write());
    const bracket = await Bun.file(join(FIXTURES, 'bracket.stl')).bytes();
    const { id: good } = await models.add('good.stl', bracket);

    let longest = 0;
    let last = performance.now();
    const beat = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 10);
    const refused = models.preview(slow).catch((error) => error);
    // It waits for the slow one, and that does not count against it.
    expect(await models.preview(good)).toEqual(drawPreview(bracket));
    clearInterval(beat);
    expect(await refused).toMatchObject({ message: expect.stringContaining('too complex') });
    expect(longest).toBeLessThan(250);
    // Not drawn again, however often someone opens the page.
    expect(models.preview(slow)).toBe(models.preview(slow));
    expect(await models.preview(slow).catch((error) => error)).toBe(await refused);

    const { id: broken } = await models.add('broken.stl', new TextEncoder().encode('x'));
    await expect(models.preview(broken)).rejects.toThrow('not an STL file');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('draws a stored model once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'preview-'));
  try {
    const models = new Models(dir);
    const { id } = await models.add('a.stl', await Bun.file(join(FIXTURES, 'bracket.stl')).bytes());
    expect(await models.preview(id)).toBe(await models.preview(id));
    await expect(models.preview('../x')).rejects.toThrow('no model');
    await expect(models.preview(crypto.randomUUID())).rejects.toThrow('no model');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
