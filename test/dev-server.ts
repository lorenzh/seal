import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLogin } from '../src/auth/open.ts';
import { openCore } from '../src/core/core.ts';
import { createFetchHandler } from '../src/http.ts';
import { FakePrinter } from './fake-printer.ts';
import recorded from './fixtures/printer-status.json';

// Runs the whole server with real slicing and a simulated printer, to work on the web interface.
// Everything is gone when it stops. It never opens a connection to a real printer.
const { ORCA_HOME = '/opt/orca', DEV_DATA, DEV_URL = 'http://localhost:8790' } = Bun.env;

const dataDir = DEV_DATA ?? (await mkdtemp(join(tmpdir(), 'slicer-dev-')));
const printers = join(dataDir, 'printers.json');
if (!(await Bun.file(printers).exists())) {
  await mkdir(dataDir, { recursive: true });
  const profile = 'Creality Ender-3 V3 KE 0.4 nozzle';
  await Bun.write(
    printers,
    JSON.stringify([{ name: 'Ender', host: '192.0.2.1', profile, plate: 'Textured PEI Plate' }]),
  );
}

const printer = new FakePrinter();
const idle = printer.status;
const core = await openCore(ORCA_HOME, dataDir, () => printer.connect());
const login = await openLogin(core, dataDir);
if (!login.owner.hasPassword()) {
  await login.owner.setUp(DEV_URL, login.owner.setupCode, 'slicer-development');
}
const handle = createFetchHandler(
  login,
  [DEV_URL],
  join(import.meta.dir, '../web/dist/web/browser'),
);

Bun.serve({
  port: 8765,
  idleTimeout: 60,
  fetch: (request) => {
    const { pathname } = new URL(request.url);
    // Switches what the simulated printer does.
    if (pathname === '/dev/printing') printer.status = { ...recorded };
    else if (pathname === '/dev/idle') printer.status = idle;
    else return handle(request);
    return new Response('ok');
  },
});
console.log(
  `Open ${DEV_URL}, the password is slicer-development. /dev/printing and /dev/idle switch the simulated printer.`,
);
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
