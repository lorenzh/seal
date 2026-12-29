import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bambuPackage } from '../src/orca/gcode.ts';
import { CONNECTIONS, openPrinter } from '../src/printer/connections.ts';
import { type Printer, reasonOf } from '../src/printer/printer.ts';
import { ACCESS_CODE, type Certificates, certificates, FakeBambu, SERIAL } from './fake-bambu.ts';
import { FakeElegoo } from './fake-elegoo.ts';
import { FakeMoonraker } from './fake-moonraker.ts';
import { FakePrusaLink, PASSWORD } from './fake-prusalink.ts';

const NAME = 'My_part_-05ab5897.gcode';
const GCODE = 'G28\nG1 X10\n';
const PACKAGE = 'PK package';
/** A Bambu Lab printer tells its changes by itself, which takes a moment. */
const HEARD_MS = 30;
const TEXTURED = { texturedPlate: true };

let dir: string;
let file: string;
let pems: Certificates;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'connections-test-'));
  file = join(dir, 'part.gcode');
  await Bun.write(file, GCODE);
  await Bun.write(bambuPackage(file), PACKAGE);
  pems = await certificates();
});
afterAll(() => rm(dir, { recursive: true, force: true }));

/** What the tests for all connections need from a stand-in. */
type Fake = {
  uploads: Map<string, string | Buffer>;
  sent: string[];
  ignores: boolean;
  show(state: 'printing' | 'paused', file: string): void;
  connect(): Printer;
  stop(): void;
};
const FAKES: Record<string, () => Fake | Promise<Fake>> = {
  Moonraker: () => new FakeMoonraker(),
  PrusaLink: () => new FakePrusaLink(),
  Elegoo: () => new FakeElegoo(),
  'Bambu Lab': () => FakeBambu.start(pems),
};

async function failure(attempt: Promise<unknown>): Promise<Error> {
  const error = await attempt.then(
    () => undefined,
    (reason: Error) => reason,
  );
  if (!error) throw new Error('It should have failed');
  return error;
}

for (const [name, start] of Object.entries(FAKES)) {
  describe(`every connection: ${name}`, () => {
    let fake: Fake;
    let printer: Printer;
    beforeEach(async () => {
      fake = await start();
      printer = fake.connect();
    });
    afterEach(() => {
      printer.close();
      fake.stop();
    });

    test('uploads the whole file, starts it and controls the print', async () => {
      const { status } = await printer.identify();
      expect(status).toMatchObject({ state: 'idle', ready: true });
      expect(fake.sent).toEqual([]);

      await printer.print(file, NAME, TEXTURED);
      expect([...fake.uploads.values()].map(String)).toEqual([
        name === 'Bambu Lab' ? PACKAGE : GCODE,
      ]);
      expect(await printer.status()).toMatchObject({ state: 'printing', ready: false, file: NAME });
      await printer.control('pause', NAME);
      expect(await printer.status()).toMatchObject({ state: 'paused', ready: false });
      await printer.control('resume', NAME);
      await printer.control('stop', NAME);
      expect(await printer.status()).toMatchObject({ state: 'stopped', ready: true });
      expect(fake.sent).toHaveLength(4);
      await printer.print(file, NAME, TEXTURED);
    });

    test('starts nothing while another print runs or waits', async () => {
      for (const state of ['printing', 'paused'] as const) {
        fake.show(state, 'other.gcode');
        await Bun.sleep(HEARD_MS);
        await expect(printer.print(file, NAME, TEXTURED)).rejects.toThrow(`it is ${state}`);
      }
      expect(fake.sent).toEqual([]);
    });

    test('notices when the printer ignores a start or a command', async () => {
      fake.ignores = true;
      await expect(printer.print(file, NAME, TEXTURED)).rejects.toThrow(
        'does not report the print',
      );
      fake.show('printing', NAME);
      await Bun.sleep(HEARD_MS);
      await expect(printer.control('pause', NAME)).rejects.toThrow('does not report it yet');
    });

    test('never touches a print that nobody meant', async () => {
      fake.show('printing', 'other.gcode');
      await expect(printer.control('stop', NAME)).rejects.toThrow('another print');
      fake.show('printing', NAME);
      await Bun.sleep(HEARD_MS);
      await expect(printer.control('resume', NAME)).rejects.toThrow('The printer is printing');
      expect(fake.sent).toEqual([]);
    });

    test('says so when the printer is off', async () => {
      fake.stop();
      const { name: kind, message } = await failure(printer.status());
      expect(kind).toBe('PrinterError');
      // Agents read this, and the address is only for the owner.
      expect(message).not.toMatch(/127\.0\.0\.1|localhost/);
      await expect(printer.print(file, NAME, TEXTURED)).rejects.toMatchObject({
        name: 'PrinterError',
      });
    });
  });
}

test('an error never tells the address of a printer', async () => {
  const host = 'No-Such-Printer.invalid';
  for (const connection of CONNECTIONS) {
    const printer = openPrinter({ connection, host, secret: 'secret', serial: SERIAL });
    const { message } = await failure(printer.status());
    printer.close();
    expect(message).toMatch(/^The printer /);
    expect(message).not.toMatch(/no-such-printer|secret/i);
  }
  const ftp = new Error('connect ECONNREFUSED 192.0.2.20:990 (control socket)');
  expect(reasonOf(ftp, '192.0.2.20')).toBe('ECONNREFUSED');
  const other = new Error('No route to 192.0.2.20, giving up');
  expect(reasonOf(other, '192.0.2.20')).toBe('No route to the printer, giving up');
  expect(reasonOf(new Error('530 Login incorrect'), '192.0.2.20')).toBe('530 Login incorrect');
});

describe('Moonraker', () => {
  let fake: FakeMoonraker;
  beforeEach(() => {
    fake = new FakeMoonraker();
  });
  afterEach(() => fake.stop());

  test('tells what is wrong with Klipper, and does not start then', async () => {
    fake.klippy = 'shutdown';
    fake.message = 'MCU shutdown: Timer too close\nmore';
    const printer = fake.connect();
    expect(await printer.status()).toMatchObject({
      ...{ state: 'unknown', ready: false, problem: 'MCU shutdown: Timer too close' },
    });
    await expect(printer.print(file, NAME, TEXTURED)).rejects.toThrow('Timer too close');
    expect(fake.sent).toEqual([]);
  });

  test('refuses without the right key, and passes on why the printer refuses', async () => {
    await expect(fake.connect('wrong').status()).rejects.toThrow('another API key');
    fake.refusal = 'Must home axis first';
    await expect(fake.connect().print(file, NAME, TEXTURED)).rejects.toThrow('Must home axis');
  });

  test('does not wait for the end of a slow command', async () => {
    fake.commandMs = 5_000;
    await fake.connect().print(file, NAME, TEXTURED);
  });

  test('knows layers only when the G-code tells them, and the time from the slicer', async () => {
    fake.uploads.set(NAME, GCODE);
    fake.show('printing', NAME);
    const printer = fake.connect();
    expect(await printer.status()).toMatchObject({
      ...{ layer: 0, totalLayers: 0, progressPercent: 25, secondsLeft: 750 },
    });
    fake.layers = { current_layer: 3, total_layer: null };
    expect(await printer.status()).toMatchObject({ layer: 3, totalLayers: 50 });
  });

  test('moves the head, homes first when it has to, and not while it works', async () => {
    const range = { x: [0, 300], y: [0, 300], z: [5, 340] } as const;
    fake.homed = 'xy';
    await fake.connect().move({ x: 250, y: 100, z: 50 }, range);
    expect(fake.sent).toEqual(['G28\nG90\nG1 Z50.00 F600\nG1 X250.00 Y100.00 F3000']);
    expect(await fake.connect().status()).toMatchObject({ state: 'busy', ready: false });
    await expect(fake.connect().move({ x: 1, y: 1, z: 50 }, range)).rejects.toThrow('not ready');
    await expect(fake.connect().move({ x: 1, y: 1, z: 341 }, range)).rejects.toThrow('Z has');
    expect(fake.sent).toHaveLength(1);
  });

  test('takes pictures only from the printer itself, and keeps the key', async () => {
    const elsewhere = { enabled: true, snapshot_url: 'http://192.0.2.9/picture' };
    const file = { enabled: true, snapshot_url: 'file:///etc/passwd' };
    fake.webcams = [elsewhere, file];
    expect((await fake.connect().status()).camera).toBe(false);
    await expect(fake.connect().photo()).rejects.toThrow('no camera');
    const own = { enabled: true, snapshot_url: `http://localhost:${fake.port}/picture` };
    fake.webcams = [elsewhere, { ...own, enabled: false }, own];
    expect((await fake.connect().photo())[0]).toBe(0xff);
  });
});

describe('PrusaLink', () => {
  let fake: FakePrusaLink;
  beforeEach(() => {
    fake = new FakePrusaLink();
  });
  afterEach(() => fake.stop());

  test('signs in with both kinds of digest, and again when the printer asks anew', async () => {
    const printer = fake.connect();
    for (const qop of [false, true]) {
      fake.qop = qop;
      fake.nonce = `nonce ${qop}`;
      expect((await printer.status()).state).toBe('idle');
    }
    await expect(fake.connect('wrong').status()).rejects.toThrow('password of PrusaLink is wrong');
    expect(JSON.stringify(fake.requests.map(({ headers }) => [...headers]))).not.toContain(
      PASSWORD,
    );
  });

  test('uploads again after its sign-in ran out, without starting by itself', async () => {
    const printer = fake.connect();
    await printer.identify();
    fake.nonce = 'second';
    await printer.print(file, NAME, TEXTURED);
    const uploads = fake.requests.filter(({ method }) => method === 'PUT');
    expect(uploads[0]?.headers.get('Print-After-Upload')).toBe('?0');
    expect(fake.sent).toEqual(['start']);
  });

  test('needs a drive, and tells when someone has to go to the printer', async () => {
    fake.show('printing', NAME);
    fake.state = 'ATTENTION';
    expect(await fake.connect().status()).toMatchObject({
      ...{ state: 'paused', ready: false, problem: 'it needs someone at its display' },
      ...{ secondsLeft: 600, progressPercent: 42, totalLayers: 0 },
    });
    fake.state = 'FINISHED';
    fake.drive = false;
    await expect(fake.connect().print(file, NAME, TEXTURED)).rejects.toThrow('USB drive');
  });
});

describe('Elegoo', () => {
  let fake: FakeElegoo;
  beforeEach(() => {
    fake = new FakeElegoo();
  });
  afterEach(() => fake.stop());

  test('sends a large file in pieces and says which side of the plate it is', async () => {
    const large = join(dir, 'large.gcode');
    await Bun.write(large, 'G1 X1.234\n'.repeat(250_000));
    await fake.connect().print(large, NAME, TEXTURED);
    expect(fake.uploads.get(NAME)).toBe(await Bun.file(large).text());
    expect(fake.started).toMatchObject([{ Filename: `/local/${NAME}`, PrintPlatformType: 0 }]);
    fake.machine = [0];
    fake.print.Status = 9;
    await fake.connect().print(file, NAME, { texturedPlate: false });
    expect(fake.started[1]).toMatchObject({ PrintPlatformType: 1 });
  });

  test('prints only on a Centauri Carbon', async () => {
    for (const name of ['Centauri Carbon 2', 'Saturn 4 Ultra', '']) {
      fake.name = name;
      await expect(fake.connect().identify()).rejects.toThrow('not a Centauri Carbon');
      await expect(fake.connect().print(file, NAME, TEXTURED)).rejects.toThrow();
    }
    expect(fake.uploads.size).toBe(0);
  });

  test('starts nothing after a broken upload, and passes on a refusal', async () => {
    fake.loses = true;
    await expect(fake.connect().print(file, NAME, TEXTURED)).rejects.toThrow('222222');
    expect(fake.sent).toEqual([]);
    fake.loses = false;
    fake.ack = 2;
    await expect(fake.connect().print(file, NAME, TEXTURED)).rejects.toThrow('does not find');
  });

  test('reads its status and takes one picture out of the video', async () => {
    fake.show('printing', `/local/${NAME}`);
    expect(await fake.connect().status()).toMatchObject({
      ...{ state: 'printing', camera: true, file: NAME, layer: 12, totalLayers: 48 },
      ...{ secondsLeft: 900, progressPercent: 25, position: { x: 10, y: 20.5, z: 3.2 } },
    });
    expect([...(await fake.connect().photo())].slice(-2)).toEqual([0xff, 0xd9]);
  });
});

describe('Bambu Lab', () => {
  let fake: FakeBambu;
  let printer: Printer;
  beforeEach(async () => {
    fake = await FakeBambu.start(pems);
    printer = fake.connect();
  });
  afterEach(() => {
    printer.close();
    fake.stop();
  });

  test('talks over one connection, and opens a new one after the printer was off', async () => {
    await Promise.all([printer.status(), printer.status()]);
    fake.tell({ gcode_state: 'RUNNING', mc_percent: 40, mc_remaining_time: 12 });
    await Bun.sleep(50);
    expect(await printer.status()).toMatchObject({
      ...{ state: 'printing', progressPercent: 40, secondsLeft: 720 },
      nozzle: { temperature: 25 },
    });
    expect(fake.connections).toBe(1);
    fake.drop();
    await Bun.sleep(50);
    expect((await printer.status()).state).toBe('printing');
    expect(fake.connections).toBe(2);
  });

  test('refuses a wrong access code', async () => {
    await expect(fake.connect('wrong').status()).rejects.toThrow('access code is wrong');
  });

  test('gives the access code only to the printer with this serial number', async () => {
    await expect(fake.connect(ACCESS_CODE, 'OTHER123').status()).rejects.toThrow('serial number');
    expect(fake.codes).toEqual([]);

    // The right serial number, but nobody known signed for it.
    const { printer: forged } = await certificates(SERIAL);
    const stranger = await FakeBambu.start({ ...pems, printer: forged });
    await expect(stranger.connect().status()).rejects.toThrow('cannot be reached');
    expect(stranger.codes).toEqual([]);
    stranger.stop();

    const between = await FakeBambu.start(pems, forged);
    const own = between.connect();
    await expect(own.print(file, NAME, TEXTURED)).rejects.toThrow('The upload failed');
    await expect(own.photo()).rejects.toThrow('no picture');
    expect(between.codes).toEqual([ACCESS_CODE]);
    own.close();
    between.stop();
  });

  test('prints the package from the place this model wants', async () => {
    await printer.print(file, NAME, TEXTURED);
    expect(fake.started[0]).toMatchObject({
      ...{ url: `file:///sdcard/${NAME}.3mf`, param: 'Metadata/plate_1.gcode' },
      ...{ subtask_name: NAME, use_ams: false },
    });
    expect([...fake.uploads.keys()]).toEqual([`${NAME}.3mf`]);
  });

  test('takes the loaded slot, or the only filled one, but never guesses', async () => {
    const tray = (...types: (string | undefined)[]) =>
      types.map((tray_type, id) => ({ id: String(id), ...(tray_type && { tray_type }) }));
    const four = [
      { id: '0', tray: tray('PLA', 'PLA') },
      { id: '1', tray: tray(undefined, 'PETG') },
    ];
    const cases: [object, object | undefined][] = [
      [
        { tray_now: '5', ams: four },
        { use_ams: true, ams_mapping: [5] },
      ],
      [{ tray_now: '254', ams: four }, { use_ams: false }],
      [
        { tray_now: '255', ams: four.slice(1) },
        { use_ams: true, ams_mapping: [5] },
      ],
      [{ tray_now: '255', ams: four }, undefined],
      [{ tray_now: '128', ams: [{ id: '128', tray: tray('PLA') }] }, undefined],
      [{ tray_now: '255', ams: [{ id: '128', tray: tray('PLA') }] }, undefined],
    ];
    for (const [ams, expected] of cases) {
      fake.report = { ...fake.report, gcode_state: 'FINISH', ams };
      const own = fake.connect();
      const before = fake.started.length;
      if (expected) await own.print(file, NAME, TEXTURED);
      else await expect(own.print(file, NAME, TEXTURED)).rejects.toThrow('Load the filament');
      expect(fake.started.slice(before)).toMatchObject(expected ? [expected] : []);
      own.close();
    }
  });

  test('says what to do when the printer refuses, and starts nothing after a bad upload', async () => {
    fake.loses = true;
    await expect(printer.print(file, NAME, TEXTURED)).rejects.toThrow('did not arrive as a whole');
    expect(fake.sent).toEqual([]);
    fake.loses = false;
    fake.refusal = 'mqtt message verify failed';
    await expect(printer.print(file, NAME, TEXTURED)).rejects.toThrow('Developer Mode');
    const bare = join(dir, 'bare.gcode');
    await Bun.write(bare, GCODE);
    await expect(printer.print(bare, NAME, TEXTURED)).rejects.toThrow('Slice it again');
  });

  test('refuses a printer with two nozzles, and does not start over an error', async () => {
    fake.tell({ print_error: 0x07008011 });
    expect(await printer.status()).toMatchObject({ ready: false, problem: 'ERROR 0700-8011' });
    fake.model = 'Bambu Lab H2D';
    await expect(fake.connect().identify()).rejects.toThrow('cannot print on a H2D');
  });

  test('takes pictures', async () => {
    expect((await printer.status()).camera).toBe(true);
    expect([...(await printer.photo())].slice(0, 2)).toEqual([0xff, 0xd8]);
    fake.model = 'Bambu Lab P2S';
    const video = fake.connect();
    expect((await video.status()).camera).toBe(false);
    await expect(video.photo()).rejects.toThrow('camera');
    video.close();
  });
});
