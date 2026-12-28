import { join } from 'node:path';
import { Access } from './core/access.ts';
import { openCore } from './core/core.ts';
import { createFetchHandler } from './http.ts';

const PORT = 8765;
const { ORCA_HOME, SLICER_DATA = 'data', SLICER_URL = '' } = Bun.env;
const WEB_DIR = join(import.meta.dir, '../web/dist/web/browser');
const [url = `http://localhost:${PORT}`, ...otherUrls] = SLICER_URL.split(',')
  .map((address) => address.trim())
  .filter(Boolean);
if (!ORCA_HOME) throw new Error('ORCA_HOME is not set. Run this in the container');

const core = await openCore(ORCA_HOME, SLICER_DATA);
const access = new Access(join(SLICER_DATA, 'access.json'));
const server = Bun.serve({
  port: PORT,
  fetch: createFetchHandler(core, access, [url, ...otherUrls], WEB_DIR),
  maxRequestBodySize: 512 * 1024 * 1024,
  // Longer than get_job waits for a running job.
  idleTimeout: 60,
});
console.log(`slicer-server listens on port ${server.port}, open ${url}, agents use ${url}/mcp`);
if (!(await access.hasPassword())) {
  console.log(`There is no password yet. Open ${url} and choose one with the setup code:`);
  console.log(access.setupCode);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(0));
