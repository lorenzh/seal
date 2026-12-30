import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

// Puts a .br and a .gz next to the large text files of the built web interface, so that the server only has
// to send them. A proxy in front often leaves JavaScript as it is.
const [dir] = Bun.argv.slice(2);
if (!dir) throw new Error('Usage: bun scripts/compress-web.ts <folder>');

const SMALLEST = 1_000;
let [before, after] = [0, 0];
for (const name of await readdir(dir, { recursive: true })) {
  if (!/\.(js|mjs|css|svg|wasm)$/.test(name)) continue;
  const file = join(dir, name);
  const content = await Bun.file(file).bytes();
  if (content.length < SMALLEST) continue;
  const params = { [constants.BROTLI_PARAM_SIZE_HINT]: content.length };
  const brotli = brotliCompressSync(content, { params });
  await Bun.write(`${file}.br`, brotli);
  await Bun.write(`${file}.gz`, gzipSync(content, { level: 9 }));
  before += content.length;
  after += brotli.length;
}
const kilobytes = (bytes: number) => `${Math.round(bytes / 1000)} kB`;
console.log(`Compressed the web interface from ${kilobytes(before)} to ${kilobytes(after)}`);
