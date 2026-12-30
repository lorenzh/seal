import { decode, encode } from 'jpeg-js';
import type { Area } from './area.ts';

/** Jev takes 280 to 1568 pixels on each side. */
const SMALLEST = 280;
const LARGEST = 1568;
const OVERVIEW_WIDTH = 1280;
const CLOSE_UP_WIDTH = 1440;
/** How much of the photo a close-up shows. Two of them overlap in the middle. */
const CLOSE_UP_SHARE = 0.55;
/** Lifts the dark parts, where the plate is. */
const GAMMA = 0.6;
const WIDEST = 1920;
const MOST_PIXELS = 20_000_000;

type Pixels = { width: number; height: number; data: Uint8Array };

/** Cuts out the part of a photo that the owner chose. The rest can show the room, and never leaves the server. */
export async function preparePhoto(
  photo: Uint8Array,
  area: Area,
): Promise<Uint8Array<ArrayBuffer>> {
  const picture = new Bun.Image(photo, { maxPixels: MOST_PIXELS });
  const { width, height } = await picture.metadata();
  const wide = Math.min(width, WIDEST);
  const whole = await read(picture, wide, Math.round((height * wide) / width));
  return write(cutOut(whole, boxOf(area, whole)));
}

type Box = { left: number; top: number; width: number; height: number };

function boxOf(area: Area, { width, height }: Pick<Pixels, 'width' | 'height'>): Box {
  const [left, top] = [Math.round((width * area.x) / 100), Math.round((height * area.y) / 100)];
  return {
    ...{ left, top },
    width: Math.max(1, Math.round((width * (area.x + area.width)) / 100) - left),
    height: Math.max(1, Math.round((height * (area.y + area.height)) / 100) - top),
  };
}

function cutOut(whole: Pixels, { left, top, width, height }: Box): Pixels {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const start = ((top + y) * whole.width + left) * 4;
    data.set(whole.data.subarray(start, start + width * 4), y * width * 4);
  }
  return { width, height, data };
}

const SHARPNESS_WIDTH = 640;
/** The lowest part of the picture shows the frame of the printer, which never moves. */
const SHARPNESS_SHARE = 0.75;

/**
 * How sharp the plate is, to compare pictures of the same camera. The plate moves towards the camera and
 * back, and that smears lines that go across. So this is how hard the hardest one in a hundred steps from one
 * row to the next is.
 */
export async function sharpness(photo: Uint8Array, area: Area): Promise<number> {
  const picture = new Bun.Image(photo, { maxPixels: MOST_PIXELS });
  const size = await picture.metadata();
  const high = Math.round((size.height * SHARPNESS_WIDTH) / size.width);
  const whole = await read(picture, SHARPNESS_WIDTH, high);
  const { width, height, data } = cutOut(whole, boxOf(area, whole));
  const bottom = Math.min(height - 1, Math.round(height * SHARPNESS_SHARE));
  const steps: number[] = [];
  for (let i = 0; i < bottom * width; i++) {
    steps.push(Math.abs((data[i * 4 + 1] ?? 0) - (data[(i + width) * 4 + 1] ?? 0)));
  }
  return steps.sort((a, b) => b - a)[Math.floor(steps.length / 100)] ?? 0;
}

export type Views = Record<'overview' | 'left' | 'right', Uint8Array<ArrayBuffer>>;

/**
 * What the model gets of one prepared photo: all of it, and both halves enlarged and brightened. A strand
 * of filament is only some pixels wide, and gets lost without that.
 */
export async function viewsOf(photo: Uint8Array): Promise<Views> {
  const picture = new Bun.Image(photo, { maxPixels: MOST_PIXELS });
  const { width, height } = await picture.metadata();
  const overview = await sized(picture, { width, height }, OVERVIEW_WIDTH);
  const whole = decode(photo, { useTArray: true, maxMemoryUsageInMB: 128 });
  const share = Math.round(width * CLOSE_UP_SHARE);
  return {
    overview,
    left: await closeUp(whole, 0, share),
    right: await closeUp(whole, width - share, share),
  };
}

async function closeUp(whole: Pixels, left: number, width: number) {
  const part = cutOut(whole, { left, top: 0, width, height: whole.height });
  brighten(part.data);
  return sized(new Bun.Image(write(part)), part, CLOSE_UP_WIDTH);
}

/** As large as the model takes it. What is too narrow or too low for it gets a black edge. */
async function sized(
  picture: Bun.Image,
  { width, height }: Pick<Pixels, 'width' | 'height'>,
  widest: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const scale = Math.min(widest / width, LARGEST / height);
  const [wide, high] = [Math.round(width * scale), Math.round(height * scale)];
  if (Math.min(wide, high) < SMALLEST) return write(framed(await read(picture, wide, high)));
  return new Uint8Array(await picture.resize(wide, high).jpeg({ quality: 85 }).bytes());
}

function framed(picture: Pixels): Pixels {
  const width = Math.max(SMALLEST, picture.width);
  const height = Math.max(SMALLEST, picture.height);
  const [left, top] = [(width - picture.width) >> 1, (height - picture.height) >> 1];
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < picture.height; y++) {
    const start = y * picture.width * 4;
    const row = picture.data.subarray(start, start + picture.width * 4);
    data.set(row, ((top + y) * width + left) * 4);
  }
  return { width, height, data };
}

/** Spreads the brightness between the darkest and the brightest pixels. */
function brighten(data: Uint8Array): void {
  const counts = new Uint32Array(256);
  for (let i = 1; i < data.length; i += 4) {
    const value = data[i] ?? 0;
    counts[value] = (counts[value] ?? 0) + 1;
  }
  const pixels = data.length / 4;
  const level = (share: number) => {
    let seen = 0;
    return counts.findIndex((count) => {
      seen += count;
      return seen >= pixels * share;
    });
  };
  const [dark, bright] = [level(0.01), level(0.99)];
  // Nothing to spread in a picture of a single color.
  if (bright - dark < 16) return;
  const curve = Uint8Array.from({ length: 256 }, (_, value) => {
    const place = Math.min(1, Math.max(0, (value - dark) / (bright - dark)));
    return Math.round(255 * place ** GAMMA);
  });
  for (let i = 0; i < data.length; i++) if (i % 4 !== 3) data[i] = curve[data[i] ?? 0] ?? 0;
}

async function read(picture: Bun.Image, width: number, height: number): Promise<Pixels> {
  const jpeg = await picture.resize(width, height).jpeg({ quality: 92 }).bytes();
  return decode(jpeg, { useTArray: true, maxMemoryUsageInMB: 128 });
}

function write({ width, height, data }: Pixels): Uint8Array<ArrayBuffer> {
  return new Uint8Array(encode({ width, height, data }, 88).data);
}
