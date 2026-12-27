import { rename } from 'node:fs/promises';

/** Replaces a JSON file in one step, so that a reader never sees half of it. */
export async function writeJson(file: string, value: unknown): Promise<void> {
  await Bun.write(`${file}.new`, `${JSON.stringify(value, null, 2)}\n`);
  await rename(`${file}.new`, file);
}
