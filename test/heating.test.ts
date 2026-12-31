import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actAs } from '../src/core/actor.ts';
import { Audit } from '../src/core/audit.ts';
import { Heating, type HeatingNews } from '../src/core/heating.ts';
import { Printers } from '../src/core/printers.ts';
import { Prints } from '../src/core/prints.ts';
import { type Db, openDatabase } from '../src/db/database.ts';
import { heatedPrinters, printers as table } from '../src/db/schema.ts';
import type { Access } from '../src/printer/connections.ts';
import type { Heat } from '../src/printer/printer.ts';
import { FakePrinter } from './fake-printer.ts';

const PRINTER = { host: '192.0.2.1', profile: 'KE', plate: 'Textured PEI Plate' as const };
const PROFILES = {
  systemProfile: async () => 'KE',
  machine: async () => ({
    vendor: 'Creality',
    space: { x: [0, 220], y: [0, 220], height: 245 } as const,
  }),
};
const MINUTE = 60_000;

let dir: string;
let printer: FakePrinter;
let other: FakePrinter;
let db: Db;
let printers: Printers;
let prints: Prints;
let heating: Heating;
let news: HeatingNews[];
/** Of the clock that nobody can set. */
let uptime = 0;

/** Opens everything on the same data, like after a restart. */
const open = () => {
  const connect = ({ host }: Access) => (host === PRINTER.host ? printer : other).connect();
  printers = new Printers(db, PROFILES, connect, new Audit(db));
  const none = undefined as never;
  prints = new Prints(none, printers, none, none, new Audit(db), none);
  heating = new Heating(db, printers, prints, new Audit(db), () => uptime);
  heating.onNews = (entry) => news.push(entry);
};
const heat = (degrees: Heat, name = 'Ender') => actAs('owner', () => heating.heat(name, degrees));
const setClock = (minutes: number) => setSystemTime(new Date(Date.now() + minutes * MINUTE));
const later = (minutes: number) => {
  uptime += minutes * MINUTE;
  setClock(minutes);
};
const targets = ({ status } = printer) => [status.targetNozzleTemp, status.targetBedTemp0];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'heating-test-'));
  [printer, other] = [new FakePrinter(), new FakePrinter()];
  for (const one of [printer, other]) {
    one.status = { ...one.status, targetNozzleTemp: 0, targetBedTemp0: 0 };
  }
  db = await openDatabase(dir);
  db.insert(table)
    .values([
      { ...PRINTER, name: 'Ender' },
      { ...PRINTER, name: 'Second', host: '192.0.2.2' },
      { ...PRINTER, name: 'Voron', host: '192.0.2.3', connection: 'moonraker' },
    ])
    .run();
  news = [];
  open();
});
afterEach(async () => {
  setSystemTime();
  printer.stop();
  other.stop();
  await rm(dir, { recursive: true, force: true });
});

test('turns off after 15 minutes what it heated, on that printer only, also after a restart', async () => {
  await heat({ nozzle: 220 });
  later(10);
  await heat({ bed: 60 });
  await heat({ nozzle: 200 }, 'Second');
  later(4);
  await heating.look();
  expect(targets()).toEqual([220, 60]);
  open();
  later(2);
  await heating.look();
  expect(targets()).toEqual([0, 60]);
  expect(targets(other)).toEqual([200, 0]);
  later(10);
  await heating.look();
  expect([targets(), targets(other), heating.list()]).toEqual([[0, 0], [0, 0], []]);
  const { entries } = new Audit(db).list();
  const subjects = entries.filter(({ agent }) => agent === 'Seal').map(({ subject }) => subject);
  expect(subjects.sort()).toEqual([
    'Ender: bed, after 15 minutes',
    'Ender: nozzle, after 15 minutes',
    'Second: nozzle, after 15 minutes',
  ]);
  expect(news).toEqual([]);
});

test.each([1, 5])('never cools a print that started since, in state %i', async (state) => {
  await heat({ nozzle: 220, bed: 60 });
  printer.status = { ...printer.status, state, deviceState: 1 };
  // Seal may have been off when it started.
  later(20);
  await heating.look();
  expect(targets()).toEqual([220, 60]);
  expect(heating.list()).toEqual([]);
});

test('turns it off too when the printer calls itself busy, or has an error', async () => {
  for (const status of [
    { state: 0, deviceState: 1 },
    { state: 3, deviceState: 0, err: { errcode: 7 } },
  ]) {
    printer.status = { ...printer.status, state: 2, deviceState: 0, err: { errcode: 0 } };
    await heat({ nozzle: 220 });
    printer.status = { ...printer.status, ...status };
    later(16);
    await heating.look();
    expect(targets()).toEqual([0, 0]);
  }
});

test('tries again when it does not turn off, and tells it once', async () => {
  await heat({ nozzle: 220 });
  // Not with another time, because the clock stands still then, and Seal would wait forever.
  db.update(heatedPrinters)
    .set({ offAt: new Date(0).toISOString() })
    .run();
  printer.fault = 'ignores control';
  await heating.look();
  await heating.look();
  expect(news.map(({ title }) => title)).toEqual(['Look at Ender now']);
  expect(heating.list()).toHaveLength(1);
  printer.fault = 'none';
  await heating.look();
  expect(targets()).toEqual([0, 0]);
  expect(news.map(({ title }) => title)).toEqual([
    'Look at Ender now',
    'Ender is not heating any more',
  ]);
});

test('says so when the printer does not answer in time, and says no address', async () => {
  await heat({ nozzle: 220 });
  printer.stop();
  await heating.look();
  expect(news).toEqual([]);
  later(16);
  await heating.look();
  expect(news).toHaveLength(1);
  expect(JSON.stringify(news)).not.toMatch(/localhost|192\.0/);
});

test('turns off later what the printer turned on too late', async () => {
  printer.fault = 'ignores control';
  await expect(heat({ nozzle: 220 })).rejects.toThrow('Look at the printer');
  printer.fault = 'none';
  await heating.look();
  printer.status = { ...printer.status, targetNozzleTemp: 220 };
  later(16);
  await heating.look();
  expect(targets()).toEqual([0, 0]);
});

test('forgets a heater that someone turned off at the printer', async () => {
  await heat({ nozzle: 220, bed: 60 });
  printer.status = { ...printer.status, targetNozzleTemp: 0 };
  later(3);
  await heating.look();
  expect(heating.list().map(({ heater }) => heater)).toEqual(['bed']);
});

test('agents turn heaters off but not on, and a printer without heating refuses', async () => {
  const agent = { id: 'a', name: 'Tester' };
  await heat({ nozzle: 220 });
  expect(() => actAs(agent, () => heating.heat('Ender', { bed: 60 }))).toThrow('Only the owner');
  await expect(actAs(agent, () => printers.heat('Ender', { bed: 60 }))).rejects.toThrow('owner');
  await actAs(agent, () => heating.turnOff('Ender', ['nozzle']));
  expect([targets(), heating.list()]).toEqual([[0, 0], []]);
  await expect(heat({ nozzle: 200 }, 'Voron')).rejects.toThrow('Seal cannot heat Voron');
});

test('a hot printer keeps its address, and can go only when it is overdue', async () => {
  await heat({ nozzle: 220 });
  const as = <T>(task: () => T) => actAs('owner', task);
  await expect(as(() => printers.change('Ender', { host: '192.0.2.9' }))).rejects.toThrow('heats');
  expect(() => as(() => printers.remove('Ender'))).toThrow('heats');
  await as(() => printers.change('Ender', { plate: 'Cool Plate' }));
  await as(() => printers.change('Second', { name: 'Third' }));
  later(16);
  await as(() => printers.change('Ender', { name: 'Old' }));
  expect(heating.list().map(({ printer }) => printer)).toEqual(['Old']);
  as(() => printers.remove('Old'));
  expect(heating.list()).toEqual([]);
});

test('a printer that cannot turn off does not keep the others hot, and the owner hears about it', async () => {
  await heat({ nozzle: 220 });
  await heat({ nozzle: 200 }, 'Second');
  later(16);
  await actAs('owner', () => printers.change('Ender', { connection: 'moonraker' }));
  await heating.look();
  expect(targets(other)).toEqual([0, 0]);
  expect(news.map(({ printer }) => printer)).toEqual(['Ender']);
});

test('drops what it stored for a printer that is gone', async () => {
  const offAt = new Date(0).toISOString();
  db.insert(heatedPrinters).values({ printer: 'Gone', heater: 'nozzle', target: 220, offAt }).run();
  await heating.look();
  expect([heating.list(), news]).toEqual([[], []]);
});

test('a printer stays as it is while something is on its way to it', async () => {
  const upload = Promise.withResolvers<void>();
  const start = prints.startInTurn('Ender', () => upload.promise);
  await Bun.sleep(1);
  await actAs('owner', async () => {
    await expect(printers.change('Ender', { name: 'New' })).rejects.toThrow('right now');
    expect(() => printers.remove('Ender')).toThrow('right now');
    await printers.change('Second', { name: 'Third' });
    upload.resolve();
    await start;
    await printers.change('Ender', { name: 'New' });
  });
});

test('tells it again for another printer that gets the old name', async () => {
  await heat({ nozzle: 220 });
  later(16);
  printer.model = 'other';
  await heating.look();
  await actAs('owner', () => printers.change('Ender', { name: 'Old' }));
  await actAs('owner', () => printers.change('Second', { name: 'Ender' }));
  await heat({ nozzle: 220 });
  later(16);
  other.model = 'other';
  await heating.look();
  expect(news.map(({ printer }) => printer)).toEqual(['Ender', 'Ender']);
});

test('one heater that someone changed does not keep the other one on', async () => {
  for (const turnOff of [
    () => heating.look(),
    () => heating.turnOff('Ender', ['nozzle', 'bed']).catch(() => {}),
  ]) {
    printer.status = { ...printer.status, state: 2, deviceState: 0, targetBedTemp0: 0 };
    await heat({ nozzle: 220, bed: 60 });
    printer.status = { ...printer.status, state: 0, deviceState: 1, targetBedTemp0: 70 };
    later(16);
    await turnOff();
    expect(targets()).toEqual([0, 70]);
    expect(heating.list().map(({ heater }) => heater)).toEqual(['bed']);
  }
});

test('an upload to one printer does not keep another one hot', async () => {
  await heat({ nozzle: 200 }, 'Second');
  await heat({ nozzle: 220 });
  const upload = Promise.withResolvers<void>();
  const start = prints.startInTurn('Ender', () => upload.promise);
  await Bun.sleep(1);
  later(16);
  const look = heating.look();
  // The next look comes while the first one still waits for the upload.
  await heating.look();
  while (targets(other)[0] !== 0) await Bun.sleep(5);
  expect(targets()).toEqual([220, 0]);
  await actAs({ id: 'a', name: 'Tester' }, () => heating.turnOff('Second', ['nozzle']));
  upload.resolve();
  await Promise.all([start, look]);
  expect(targets()).toEqual([0, 0]);
});

test('starts wait for each other, also on two printers', async () => {
  const first = Promise.withResolvers<void>();
  const order: string[] = [];
  const one = prints.startInTurn('Ender', () => first.promise.then(() => void order.push('one')));
  const two = prints.startInTurn('Second', async () => void order.push('two'));
  await prints.inTurn('Second', async () => void order.push('heat'));
  first.resolve();
  await Promise.all([one, two]);
  expect(order).toEqual(['heat', 'one', 'two']);
});

test('never cools a print that goes on after a pause', async () => {
  await heat({ nozzle: 220 });
  // The printer heats up with the temperature of the print.
  printer.status = { ...printer.status, state: 0, deviceState: 1, targetNozzleTemp: 210 };
  await expect(heating.turnOff('Ender', ['nozzle'])).rejects.toThrow('busy');
  later(16);
  await heating.look();
  expect(targets()).toEqual([210, 0]);
});

test('forgets the heat as soon as a print starts', async () => {
  await heat({ nozzle: 220 });
  await heat({ nozzle: 200 }, 'Second');
  prints.onStarted('Ender');
  expect(heating.list().map(({ printer }) => printer)).toEqual(['Second']);
});

test.each([-180, -14, 600])('turns off after 15 minutes when the clock moves by %i', async (by) => {
  await heat({ nozzle: 220 });
  later(14);
  setClock(by);
  await heating.look();
  expect(targets()).toEqual([220, 0]);
  uptime += 2 * MINUTE;
  await heating.look();
  expect(targets()).toEqual([0, 0]);
});

test('turns off after a restart when the clock went back since', async () => {
  await heat({ nozzle: 220 });
  setClock(-180);
  open();
  await heating.look();
  expect(targets()).toEqual([0, 0]);
});

test('keeps the address when the heat starts while the owner changes it', async () => {
  const machine = PROFILES.machine;
  const reading = Promise.withResolvers<void>();
  PROFILES.machine = () => reading.promise.then(machine);
  try {
    const change = actAs('owner', () => printers.change('Ender', { host: '192.0.2.9' }));
    PROFILES.machine = machine;
    await heat({ nozzle: 220 });
    reading.resolve();
    await expect(change).rejects.toThrow('heats');
  } finally {
    PROFILES.machine = machine;
  }
  expect(heating.list()).toHaveLength(1);
});

test('does not take a status without the targets for a heater that is off', async () => {
  await heat({ nozzle: 220 });
  const { targetNozzleTemp: _, ...partial } = printer.status;
  printer.status = partial;
  later(3);
  // A real clock, because it waits for the rest of the status.
  setSystemTime();
  db.update(heatedPrinters)
    .set({ offAt: new Date(Date.now() + 10 * MINUTE).toISOString() })
    .run();
  await heating.look();
  expect(heating.list()).toHaveLength(1);
});
