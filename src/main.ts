import { join } from 'node:path';
import { openLogin } from './auth/open.ts';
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
const login = await openLogin(core, SLICER_DATA);
core.printWatch.start();
core.guard.start();
core.inspections.start();
core.cleanup.start();
const server = Bun.serve({
  port: PORT,
  fetch: createFetchHandler(login, [url, ...otherUrls], WEB_DIR),
  maxRequestBodySize: 512 * 1024 * 1024,
  // Longer than get_job waits for a running job.
  idleTimeout: 60,
});
console.log(`slicer-server listens on port ${server.port}, open ${url}, agents use ${url}/mcp`);
if (await login.owner.isOpen()) {
  console.log(`There is no user yet. Whoever opens ${url} first chooses the password`);
} else if (!login.owner.hasUser()) {
  console.log('There is no user yet. Choose the password with: bun src/access-cli.ts password');
}

let stopping = false;
async function stop(): Promise<void> {
  // Whoever asks twice does not want to wait.
  if (stopping) process.exit(1);
  stopping = true;
  await core.prints.close();
  // Lets the answers go out. Pages that wait for something would hold it up for longer.
  await Promise.race([server.stop(), Bun.sleep(1_000)]);
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, stop);
