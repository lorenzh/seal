import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Audit } from '../src/core/audit.ts';
import { Printers } from '../src/core/printers.ts';
import { openDatabase } from '../src/db/database.ts';
import { printers as table } from '../src/db/schema.ts';
import { PrinterError, readStatus } from '../src/printer/creality.ts';
import recorded from './fixtures/printer-status.json';

afterEach(() => {
  setSystemTime();
});

test('a printer that is off does not hold up the others after the first look', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'printers-test-'));
  const config = { profile: 'KE', plate: 'Textured PEI Plate' as const };
  const hosts = ['on', 'off'].map((host) => ({ ...config, name: host, host }));
  const db = await openDatabase(dir);
  db.insert(table).values(hosts).run();
  let answer = Promise.withResolvers<ReturnType<typeof readStatus>>();
  const open = (host: string) => ({
    status: () => (host === 'on' ? Promise.resolve(readStatus(recorded)) : answer.promise),
    identify: () => Promise.reject(new Error('Not in this test')),
    photo: () => Promise.reject(new Error('Not in this test')),
    print: () => Promise.reject(new Error('Not in this test')),
    control: () => Promise.reject(new Error('Not in this test')),
    move: () => Promise.reject(new Error('Not in this test')),
  });
  const profiles = { systemProfile: async () => 'KE' };
  const printers = new Printers(db, profiles, open, new Audit(db));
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
