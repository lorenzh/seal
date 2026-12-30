import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actAs } from '../src/core/actor.ts';
import { Audit } from '../src/core/audit.ts';
import { type PrintEnd, PrintWatch } from '../src/core/print-watch.ts';
import { Printers } from '../src/core/printers.ts';
import { type Db, openDatabase } from '../src/db/database.ts';
import { printers as table } from '../src/db/schema.ts';
import type { Access } from '../src/printer/connections.ts';
import type { Control } from '../src/printer/printer.ts';
import { FakePrinter } from './fake-printer.ts';

const FILE = 'Bracket-05ab5897.gcode';
const PRINTER = { host: '192.0.2.1', profile: 'KE', plate: 'Textured PEI Plate' as const };
const PROFILES = {
  systemProfile: async () => 'KE',
  machine: async () => ({
    vendor: 'Creality',
    space: { x: [0, 220], y: [0, 220], height: 245 } as const,
  }),
};
const printing = { state: 1, deviceState: 1, printFileName: `/usr/data/${FILE}` };

let dir: string;
let printer: FakePrinter;
let other: FakePrinter;
let db: Db;
let printers: Printers;
let watch: PrintWatch;
let news: PrintEnd[];

/** Opens everything on the same data, like after a restart. */
const open = () => {
  const connect = ({ host }: Access) => (host === PRINTER.host ? printer : other).connect();
  printers = new Printers(db, PROFILES, connect, new Audit(db));
  watch = new PrintWatch(db, printers);
  watch.onNews = (entry) => news.push(entry);
};
/** Sets what the printer reports and looks at it, without the answer from before. */
const see = async (status: Record<string, unknown>) => {
  printer.status = { ...printer.status, ...status };
  for (const link of Reflect.get(printers, 'links').values()) link.reading = undefined;
  await watch.look();
};
const control = (action: Control, file = FILE, as: Parameters<typeof actAs>[0] = 'owner') =>
  actAs(as, () => printers.control('Ender', action, file));
const sent = () =>
  printer.commands.filter(({ method }) => method === 'set').map(({ params }) => params);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'control-test-'));
  [printer, other] = [new FakePrinter(), new FakePrinter()];
  db = await openDatabase(dir);
  db.insert(table)
    .values([
      { ...PRINTER, name: 'Ender' },
      { ...PRINTER, name: 'Second', host: '192.0.2.2' },
    ])
    .run();
  news = [];
  open();
});
afterEach(async () => {
  printer.stop();
  other.stop();
  await rm(dir, { recursive: true, force: true });
});

test('pauses, resumes and stops the print on that printer only, and tells no news of it', async () => {
  other.status = { ...other.status, ...printing };
  await see(printing);
  const states = [];
  for (const action of ['pause', 'resume', 'stop'] as const) {
    await control(action);
    states.push(printer.status.state);
    await watch.look();
  }
  expect(states).toEqual([5, 1, 4]);
  expect(sent()).toEqual([{ pause: 1 }, { pause: 0 }, { stop: 1 }]);
  expect(other.commands).toEqual([]);
  expect(news).toEqual([]);
  const { entries } = new Audit(db).list();
  expect(entries.map(({ action, subject }) => [action, subject])).toEqual([
    ['print-stopped', 'Bracket on Ender'],
    ['print-resumed', 'Bracket on Ender'],
    ['print-paused', 'Bracket on Ender'],
  ]);
});

test('sends nothing for an agent, another print or a state that does not fit', async () => {
  await see(printing);
  const agent = { id: 'a', name: 'Tester' };
  await expect(control('stop', FILE, agent)).rejects.toThrow('Only the owner');
  await expect(control('stop', 'Other-11111111.gcode')).rejects.toThrow('Nothing was sent');
  await expect(control('resume')).rejects.toThrow('Nothing was sent. The printer is printing');
  printer.status = { ...printer.status, state: 2, deviceState: 0 };
  await expect(control('stop')).rejects.toThrow('Nothing was sent. The printer is finished');
  expect(sent()).toEqual([]);
  expect(new Audit(db).list().entries).toEqual([]);
});

test('says so when the printer does not do it, and records nothing', async () => {
  await see(printing);
  printer.fault = 'ignores control';
  await expect(control('stop')).rejects.toThrow('Look at the printer');
  expect(new Audit(db).list().entries).toEqual([]);
  // It goes on, so its end is still news.
  await see({});
  await see({ state: 2, deviceState: 0 });
  expect(news.map(({ title }) => title)).toEqual(['Bracket is finished']);
});

test('tells once that a print is finished, also after a restart', async () => {
  await see({ state: 2, deviceState: 0 });
  expect(news).toEqual([]);
  await see(printing);
  // For a moment while it prints.
  await see({ state: 0 });
  open();
  await see({ state: 2, deviceState: 0 });
  await see({});
  expect(news).toEqual([
    {
      ...{ printer: 'Ender', file: FILE, title: 'Bracket is finished' },
      body: 'Ender. Take it off the build plate.',
      finished: true,
    },
  ]);
});

test.each([
  [{ state: 3, deviceState: 0, err: { errcode: 7 } }, ['Bracket failed']],
  [{ state: 4, deviceState: 0, err: { errcode: 7 } }, ['Bracket failed']],
  [{ state: 5 }, ['Bracket is paused']],
  [{ state: 0, deviceState: 0 }, ['Bracket is not printing any more']],
  [{ state: 4, deviceState: 0 }, []],
])('after printing, %o is the news %p', async (status, titles) => {
  await see(printing);
  await see(status);
  await see({});
  expect(news.map(({ title }) => title)).toEqual(titles);
  expect(news.some(({ finished }) => finished)).toBe(false);
});

test('a printer that is off for a while has no news', async () => {
  await see(printing);
  const { status } = printer;
  printer.stop();
  await see({});
  expect(news).toEqual([]);
  printer = new FakePrinter();
  printer.status = status;
  open();
  await see({ state: 2, deviceState: 0 });
  expect(news).toHaveLength(1);
});

test('goes on after a pause without waiting for the heat, and takes no stop until then', async () => {
  await see(printing);
  await control('pause');
  // Longer than the server waits.
  printer.busyMs = 1_000;
  await control('resume');
  const [status] = await printers.list();
  expect(status).toMatchObject({ status: { state: 'busy', ready: false } });
  await expect(control('stop')).rejects.toThrow('Nothing was sent. The printer is busy');
  await see({});
  expect(sent()).toEqual([{ pause: 1 }, { pause: 0 }]);
  expect(news).toEqual([]);
});

describe('moving the head', () => {
  const to = { x: 110, y: 100, z: 50 };
  const move = (position = to, as: Parameters<typeof actAs>[0] = 'owner') =>
    actAs(as, () => printers.move('Ender', position));

  test('goes up before it goes sideways, and down after it', async () => {
    await move();
    await move({ ...to, x: 20.123, z: 5 });
    expect(sent()).toEqual([
      { gcodeCmd: 'G90\nG1 Z50.00 F600\nG1 X110.00 Y100.00 F3000' },
      { gcodeCmd: 'G90\nG1 X20.12 Y100.00 F3000\nG1 Z5.00 F600' },
    ]);
    const { entries } = new Audit(db).list();
    expect(entries.map(({ action }) => action)).toEqual(['head-moved', 'head-moved']);
  });

  test('homes first when the printer lost its position', async () => {
    printer.status = { ...printer.status, autohome: 'X:1 Y:1 Z:0' };
    printer.busyMs = 1_000;
    await move();
    expect(sent()).toEqual([{ gcodeCmd: 'G28\nG90\nG1 Z50.00 F600\nG1 X110.00 Y100.00 F3000' }]);
  });

  test.each([
    ['printing', printing],
    ['paused', { ...printing, state: 5 }],
    ['busy', { state: 0, deviceState: 1 }],
    ['error 7', { state: 0, deviceState: 0, err: { errcode: 7 } }],
  ])('sends nothing while it is %s', async (reason, status) => {
    printer.status = { ...printer.status, ...status };
    await expect(move()).rejects.toThrow(reason);
    expect(sent()).toEqual([]);
  });

  test('sends nothing for an agent or a place it cannot reach', async () => {
    await expect(move(to, { id: 'a', name: 'Tester' })).rejects.toThrow('Only the owner');
    for (const wrong of [{ x: 221 }, { y: -1 }, { z: 4.9 }, { z: 241 }, { x: Number.NaN }]) {
      await expect(move({ ...to, ...wrong })).rejects.toThrow('has to be between');
    }
    expect(sent()).toEqual([]);
  });

  test('says so when the printer does not move, and records nothing', async () => {
    printer.fault = 'ignores control';
    await expect(move()).rejects.toThrow('Look at the printer');
    expect(new Audit(db).list().entries).toEqual([]);
  });
});
