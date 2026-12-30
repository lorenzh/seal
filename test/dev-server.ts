import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encode } from 'jpeg-js';
import { openLogin } from '../src/auth/open.ts';
import { actAs } from '../src/core/actor.ts';
import { openCore } from '../src/core/core.ts';
import { createFetchHandler } from '../src/http.ts';
import type { Access } from '../src/printer/connections.ts';
import { certificates, FakeBambu } from './fake-bambu.ts';
import { FakeCamera, grayPhoto } from './fake-camera.ts';
import { FakeElegoo } from './fake-elegoo.ts';
import { FakeMoonraker } from './fake-moonraker.ts';
import { FakePrinter } from './fake-printer.ts';
import { FakePrusaLink } from './fake-prusalink.ts';
import recorded from './fixtures/printer-status.json';

// Runs the whole server with real slicing and a simulated printer, to work on the web interface.
// Everything is gone when it stops. It never opens a connection to a real printer.
const { ORCA_HOME = '/opt/orca', DEV_DATA, DEV_URL = 'http://localhost:8790' } = Bun.env;

const dataDir = DEV_DATA ?? (await mkdtemp(join(tmpdir(), 'seal-dev-')));
const printer = new FakePrinter();
printer.busyMs = 8_000;
const idle = printer.status;
const [moonraker, prusa, elegoo] = [new FakeMoonraker(), new FakePrusaLink(), new FakeElegoo()];
const bambu = await FakeBambu.start(await certificates());
/** The address does not matter. The keys are in the files of the simulated printers. */
function open({ connection, secret, serial }: Access) {
  if (connection === 'moonraker') return moonraker.connect(secret ?? '');
  if (connection === 'prusalink') return prusa.connect(secret ?? '');
  if (connection === 'bambu') return bambu.connect(secret ?? '', serial ?? '');
  if (connection === 'elegoo') return elegoo.connect();
  return printer.connect();
}
const size = { width: 1280, height: 720 };
const gray = Buffer.alloc(size.width * size.height * 4, 120);
printer.photo = new Uint8Array(encode({ data: gray, ...size }, 80).data);
/** Every third check finds something. */
let checks = 0;
const core = await openCore(ORCA_HOME, dataDir, open, async () => {
  const tangle = ++checks % 3 === 0 ? 0.91 : 0.08;
  const answers = { loose: 0.12, tangle, strand: 0.2, blob: 0.35, visible: 0.94 };
  const photos = [0.2, 0, -0.3].map((shift) => ({
    model: 'simulated',
    answers: Object.fromEntries(
      Object.entries(answers).map(([name, value]) => [
        name,
        { noul: Math.min(1, Math.max(0, value + shift)) },
      ]),
    ),
  }));
  return { model: 'simulated', answers, tokens: 3_900, raw: { photos } };
});
if (!core.printers.hasAny()) {
  const profile = 'Creality Ender-3 V3 KE 0.4 nozzle';
  const ender = { name: 'Ender', host: '192.0.2.1', profile, plate: 'Textured PEI Plate' as const };
  await actAs('owner', () => core.printers.add(ender));
}
const login = await openLogin(core, dataDir);
if (!login.owner.hasUser()) {
  await login.owner.choosePassword('seal-development');
}
core.printWatch.start(5_000);
core.guard.start(5_000);
core.inspections.start();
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
  `Open ${DEV_URL}, the password is seal-development. /dev/printing and /dev/idle switch the simulated printer.`,
);
console.log(
  `Simulated cameras to add in the settings: ${[90, 190].map((gray) => new FakeCamera(grayPhoto(gray)).url).join(' ')}`,
);
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
