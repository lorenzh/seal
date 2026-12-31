import { join } from 'node:path';
import { openLogin } from './auth/open.ts';
import { openCore } from './core/core.ts';
import { createFetchHandler } from './http.ts';

const {
  // Where `bun run setup` puts it. The image brings its own.
  ORCA_HOME = join(import.meta.dir, '../.orca'),
  SEAL_DATA = 'data',
  SEAL_URL = '',
  // Only this computer, until the owner opens it to others.
  SEAL_BIND = '127.0.0.1',
  SEAL_PORT = '8765',
} = Bun.env;
const PORT = Number(SEAL_PORT);
const WEB_DIR = join(import.meta.dir, '../web/dist/web/browser');
const [url = `http://localhost:${PORT}`, ...otherUrls] = SEAL_URL.split(',')
  .map((address) => address.trim())
  .filter(Boolean);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65_535) {
  console.error(`SEAL_PORT is "${SEAL_PORT}", which is no port`);
  process.exit(1);
}
if (!(await Bun.file(join(ORCA_HOME, 'system-profiles.json')).exists())) {
  console.error('OrcaSlicer is not set up yet. Run: bun run setup <OrcaSlicer.AppImage>');
  process.exit(1);
}

const core = await openCore(ORCA_HOME, SEAL_DATA);
const login = await openLogin(core, SEAL_DATA);
core.printWatch.start();
core.guard.start();
core.heating.start();
core.inspections.start();
core.cleanup.start();
const server = Bun.serve({
  port: PORT,
  hostname: SEAL_BIND,
  fetch: createFetchHandler(login, [url, ...otherUrls], WEB_DIR),
  maxRequestBodySize: 512 * 1024 * 1024,
  // Longer than get_job waits for a running job.
  idleTimeout: 60,
});
console.log(`Seal listens on port ${server.port}, open ${url}, agents use ${url}/mcp`);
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
