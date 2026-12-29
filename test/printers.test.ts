import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Audit } from '../src/core/audit.ts';
import { Printers } from '../src/core/printers.ts';
import { openDatabase } from '../src/db/database.ts';
import { printers as table } from '../src/db/schema.ts';
import type { Access } from '../src/printer/connections.ts';
import { readStatus } from '../src/printer/creality.ts';
import { Printer, PrinterError, type PrinterStatus } from '../src/printer/printer.ts';
import recorded from './fixtures/printer-status.json';

afterEach(() => {
  setSystemTime();
});

const PROFILES = {
  systemProfile: async () => 'KE',
  machine: async () => ({
    vendor: 'Creality',
    space: { x: [0, 220], y: [0, 220], height: 245 } as const,
  }),
};

class StatusOnly extends Printer {
  constructor(override readonly status: () => Promise<PrinterStatus>) {
    super({ replyMs: 1, startMs: 1, pollMs: 1 });
  }
  photo = unused;
  checkModel = unused;
  upload = unused;
  start = unused;
  send = unused;
}
const unused = () => Promise.reject(new Error('Not in this test'));

test('a printer that is off does not hold up the others after the first look', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'printers-test-'));
  const config = { profile: 'KE', plate: 'Textured PEI Plate' as const };
  const hosts = ['on', 'off'].map((host) => ({ ...config, name: host, host }));
  const db = await openDatabase(dir);
  db.insert(table).values(hosts).run();
  let answer = Promise.withResolvers<ReturnType<typeof readStatus>>();
  const open = ({ host }: Access) =>
    new StatusOnly(() => (host === 'on' ? Promise.resolve(readStatus(recorded)) : answer.promise));
  const printers = new Printers(db, PROFILES, open, new Audit(db));
  const online = async () => (await printers.list()).map((printer) => printer.online);

  answer.promise.catch(() => undefined);
  answer.reject(new PrinterError('The printer did not answer in time'));
  expect(await online()).toEqual([true, false]);

  // The next look at the printer takes a while. Until then the last answer counts.
  answer = Promise.withResolvers();
  setSystemTime(Date.now() + 6_000);
  expect(await online()).toEqual([true, false]);

  answer.resolve(readStatus(recorded));
  await Bun.sleep(0);
  expect(await online()).toEqual([true, true]);
  await rm(dir, { recursive: true, force: true });
});
