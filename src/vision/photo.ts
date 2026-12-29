import { decode, encode } from 'jpeg-js';

/** Jev takes 280 to 1568 pixels on each side. This is enough to see a strand of filament. */
const WIDTH = 1280;
const SMALLEST = 280;
const MOST_PIXELS = 20_000_000;

/** Makes a photo small, and cuts off its upper part, which shows the room and not the print. */
export async function preparePhoto(
  photo: Uint8Array,
  cutPercent: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const picture = new Bun.Image(photo, { maxPixels: MOST_PIXELS });
  const { width, height } = await picture.metadata();
  const small = await picture
    .resize(WIDTH, Math.round((height * WIDTH) / width))
    .jpeg({ quality: 90 })
    .bytes();
  const whole = decode(small, { useTArray: true, maxMemoryUsageInMB: 128 });
  const cut = Math.min(
    Math.round((whole.height * cutPercent) / 100),
    Math.max(0, whole.height - SMALLEST),
  );
  // Four bytes for each pixel, row after row.
  const data = whole.data.subarray(cut * whole.width * 4);
  const { data: jpeg } = encode({ data, width: whole.width, height: whole.height - cut }, 80);
  return new Uint8Array(jpeg);
}
