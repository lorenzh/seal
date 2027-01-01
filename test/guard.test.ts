import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { actAs } from '../src/core/actor.ts';
import { guardedPrints } from '../src/db/schema.ts';
import { Browser } from './browser.ts';
import { connect, PUBLIC_URL } from './client.ts';
import { FakePrinter } from './fake-printer.ts';
import recorded from './fixtures/printer-status.json';

const PASSWORD = 'correct horse battery';
const OTHER = { ...recorded, printFileName: '/usr/data/other.gcode' };

let dir: string;
let printer: FakePrinter;
let replacement: FakePrinter | undefined;
let server: Awaited<ReturnType<typeof connect>>;
let owner: Browser;
let notices: Record<string, string>[];
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'guard-test-'));
  printer = new FakePrinter();
  printer.status = { ...recorded };
  notices = [];
  const machine = { kind: 'machine', name: 'KE', formerNames: [], compatiblePrinters: [] };
  const index = { profiles: [machine], settings: { machine: [], process: [], filament: [] } };
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(index));
  const ender = { name: 'Ender', host: '192.0.2.1', profile: 'KE', plate: 'Cool Plate' };
  await Bun.write(join(dir, 'data/printers.json'), JSON.stringify([ender]));
  server = await connect(
    join(dir, 'orca'),
    join(dir, 'data'),
    ({ host }) => (host === 'second.test' && replacement ? replacement : printer).connect(),
    undefined,
    async (_, payload) => {
      notices.push(JSON.parse(String(payload)));
      return { statusCode: 201, body: '', headers: {} };
    },
  );
  owner = new Browser(server.anonymous, PUBLIC_URL);
  await server.owner.choosePassword(PASSWORD);
  await owner.json('POST', '/api/session', { password: PASSWORD });
  const device = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    keys: { p256dh: 'p', auth: 'a' },
  };
  await owner.json('POST', '/api/security/devices', { device, isNew: true });
  notices = [];
  file = (await owner.json('GET', '/api/printers')).body[0].status.file;
});
afterEach(async () => {
  setSystemTime();
  printer.stop();
  replacement?.stop();
  replacement = undefined;
  await rm(dir, { recursive: true, force: true });
});

const turn = (on: boolean, name = file) =>
  owner.json('POST', '/api/printers/Ender/guard', { on, file: name });
const edit = (details: object) => owner.json('PATCH', '/api/printers/Ender', details);
const pause = (reason = 'Strands everywhere') =>
  server.call('emergency_pause', { printer: 'Ender', reason });
const later = (minutes: number) => setSystemTime(new Date(Date.now() + minutes * 60_000));
const sent = () =>
  printer.commands.filter(({ method }) => method === 'set').map(({ params }) => params);
const actions = () =>
  server.core.audit.list().entries.map(({ action, agent }) => [action, agent] as const);

test('an agent pauses only while the owner allows it, and the print stops without an answer', async () => {
  await expect(pause()).rejects.toThrow('only the user can turn it on');
  expect(sent()).toEqual([]);
  expect((await turn(true)).status).toBe(200);
  expect((await server.call('list_printers', {}))[0].emergencyPause).toEqual({ on: true });

  const paused = await pause('Strands\n everywhere');
  expect(paused).toMatchObject({ file, paused: { by: 'Tester', reason: 'Strands everywhere' } });
  expect(sent()).toEqual([{ pause: 1 }]);
  expect(notices).toMatchObject([
    { title: expect.stringContaining('is paused'), path: '/printer' },
  ]);
  expect(notices[0]?.body).toContain('Tester sees: Strands everywhere');
  // Asking again is no second command.
  await pause();
  expect(sent()).toHaveLength(1);

  later(9);
  await server.core.guard.look();
  expect(sent()).toHaveLength(1);
  later(2);
  await server.core.guard.look();
  expect(sent()).toEqual([{ pause: 1 }, { stop: 1 }]);
  expect(notices.at(-1)?.title).toContain('is stopped');
  expect(server.core.guard.list()).toEqual([]);
  expect(actions().slice(0, 3)).toEqual([
    ['guard-stopped', 'Seal'],
    ['guard-paused', 'Tester'],
    ['guard-on', null],
  ]);
});

test('an answer of the owner keeps the print', async () => {
  await turn(true);
  await pause();
  expect((await turn(false)).status).toBe(200);
  later(30);
  await server.core.guard.look();
  expect(sent()).toHaveLength(1);

  await turn(true);
  const resume = { action: 'resume', file };
  await owner.json('POST', '/api/printers/Ender/control', resume);
  await pause();
  await owner.json('POST', '/api/printers/Ender/control', resume);
  later(2);
  await server.core.guard.look();
  expect(server.core.guard.list()).toEqual([{ printer: 'Ender', file, forAgents: true }]);
  // A pause of its own, much later, is not the one that nobody answered.
  await owner.json('POST', '/api/printers/Ender/control', { action: 'pause', file });
  later(30);
  await server.core.guard.look();
  expect(sent().filter((params) => 'stop' in (params as object))).toEqual([]);
});

const control = (action: string) =>
  owner.json('POST', '/api/printers/Ender/control', { action, file });
const stops = () => sent().filter((params) => 'stop' in (params as object));

test('a pause of the owner at the same moment is no pause that nobody answered', async () => {
  await turn(true);
  const [own, agent] = await Promise.allSettled([control('pause'), pause()]);
  expect(own).toMatchObject({ status: 'fulfilled', value: { status: 200 } });
  expect(agent.status).toBe('rejected');
  later(11);
  await server.core.guard.look();
  expect(stops()).toEqual([]);
  expect(server.core.guard.list()).toEqual([{ printer: 'Ender', file, forAgents: true }]);
});

test('a resume counts at once, also when the owner pauses again right after it', async () => {
  await turn(true);
  await pause();
  expect((await control('resume')).status).toBe(200);
  expect((await control('pause')).status).toBe(200);
  later(11);
  await server.core.guard.look();
  expect(stops()).toEqual([]);
});

test('a resume that the printer does not show yet counts too, a refused one does not', async () => {
  await turn(true);
  await pause();
  printer.fault = 'ignores control';
  expect((await control('resume')).status).toBe(502);
  expect(server.core.guard.list()).toEqual([{ printer: 'Ender', file, forAgents: true }]);

  printer.fault = 'none';
  printer.status = { ...recorded };
  await pause();
  printer.model = 'other';
  expect((await control('resume')).status).toBe(502);
  printer.model = 'F005';
  later(11);
  await server.core.guard.look();
  expect(stops()).toHaveLength(1);
});

test('a later pause is another one when someone resumed the print out of sight', async () => {
  await turn(true);
  await pause();
  await server.core.guard.look();
  // Resumed at the display while Seal was off. Then the print reached a planned pause.
  printer.status = { ...printer.status, layer: Number(recorded.layer) + 5 };
  later(60);
  await server.core.guard.look();
  expect(stops()).toEqual([]);
  later(60);
  await server.core.guard.look();
  expect(stops()).toEqual([]);
});

test('a stop waits for a resume that is on its way', async () => {
  printer.status = { ...recorded, state: 5 };
  printer.slowMs = 150;
  printer.busyMs = 2_000;
  const [resume, stop] = await Promise.all([control('resume'), control('stop')]);
  expect(resume.status).toBe(200);
  // It heats up by now, and a KE would hang.
  expect(stop).toMatchObject({ status: 502, body: { error: expect.stringContaining('busy') } });
  expect(sent()).toEqual([{ pause: 0 }]);
});

test('a stop does not wait for a pause that the printer ignores', async () => {
  printer.fault = 'ignores control';
  const pausing = control('pause');
  while (!sent().length) await Bun.sleep(5);
  const stopping = control('stop');
  while (sent().length < 2) await Bun.sleep(5);
  expect(await Promise.race([pausing, 'still waits'])).toBe('still waits');
  await Promise.all([pausing, stopping]);
});

test('is good for one print only', async () => {
  expect((await turn(true, 'other.gcode')).status).toBe(400);
  await turn(true);
  printer.status = OTHER;
  await expect(pause()).rejects.toThrow('off for this print');
  expect(sent()).toEqual([]);
  await server.core.guard.look();
  expect(server.core.guard.list()).toEqual([]);

  printer.status = { ...recorded };
  await turn(true);
  await pause();
  printer.status = OTHER;
  later(20);
  await server.core.guard.look();
  expect(sent()).toHaveLength(1);
});

test('stays on when the owner gives the printer another name', async () => {
  const rename = (from: string, name: string) =>
    owner.json('PATCH', `/api/printers/${from}`, { name });
  await turn(true);
  // Left from a printer that is gone, and of another one.
  const left = { file: 'left.gcode', forAgents: true };
  server.core.db
    .insert(guardedPrints)
    .values([
      { ...left, printer: 'Old' },
      { ...left, printer: 'Other' },
    ])
    .run();
  expect((await rename('Ender', 'Old')).status).toBe(200);
  expect(server.core.guard.list().map((print) => [print.printer, print.file])).toEqual(
    expect.arrayContaining([
      ['Old', file],
      ['Other', 'left.gcode'],
    ]),
  );
  await server.core.guard.look();
  await server.call('emergency_pause', { printer: 'Old', reason: 'Strands' });
  expect(sent()).toEqual([{ pause: 1 }]);

  // The time to answer goes on.
  later(6);
  expect((await rename('Old', 'New')).status).toBe(200);
  await server.core.guard.look();
  expect(sent()).toHaveLength(1);
  later(5);
  await server.core.guard.look();
  expect(sent()).toEqual([{ pause: 1 }, { stop: 1 }]);
  expect(server.core.guard.list()).toEqual([]);
});

test('a change of address cannot give another printer the stop, even with a new name', async () => {
  replacement = new FakePrinter();
  // Someone paused the same file on a different printer, without an emergency pause.
  replacement.status = { ...recorded, state: 5 };
  await turn(true);
  await pause();
  later(6);
  const changed = await edit({ name: 'New', host: 'second.test' });
  later(3);
  await server.core.guard.look();
  expect(sent()).toEqual([{ pause: 1 }]);
  later(1);
  await server.core.guard.look();
  expect(replacement.commands.filter(({ method }) => method === 'set')).toEqual([]);
  expect(sent()).toEqual([{ pause: 1 }, { stop: 1 }]);
  expect(changed.status).toBe(400);
  expect(changed.body.error).toContain('emergency pause');
  expect((await edit({ name: 'New', host: 'second.test' })).status).toBe(200);
});

test('keeps the device while a guard is armed or only the monitoring paused it', async () => {
  await turn(true);
  expect((await edit({ host: 'second.test' })).status).toBe(400);
  expect((await edit({ connection: 'moonraker' })).status).toBe(400);
  await turn(false);
  await server.core.guard.pauseByMonitoring('Ender', file, 'Loose part');
  expect((await edit({ host: 'second.test' })).status).toBe(400);
  expect((await edit({ name: 'New' })).status).toBe(200);
  expect(server.core.guard.list()[0]).toMatchObject({ printer: 'New', forAgents: false });
  later(11);
  await server.core.guard.look();
  expect(sent()).toEqual([{ pause: 1 }, { stop: 1 }]);
});

test('a failed guard write rolls back the rename and keeps the original deadline', async () => {
  await turn(true);
  await pause();
  const { db } = server.core;
  const before = server.core.guard.list();
  later(6);
  db.run(sql`CREATE TEMP TRIGGER fail_guard_write BEFORE UPDATE ON guarded_prints
    BEGIN SELECT RAISE(ABORT, 'guard write failed'); END;`);
  try {
    await expect(
      actAs('owner', () => server.core.printers.change('Ender', { name: 'New' })),
    ).rejects.toThrow();
  } finally {
    db.run(sql`DROP TRIGGER fail_guard_write`);
  }
  expect(server.core.printers.has('Ender')).toBe(true);
  expect(server.core.printers.has('New')).toBe(false);
  expect(server.core.guard.list()).toEqual(before);
  expect(actions().map(([action]) => action)).not.toContain('printer-changed');
  // Open the saved state again, without the original in-memory listeners or connection.
  server = await connect(join(dir, 'orca'), join(dir, 'data'), () => printer.connect());
  later(5);
  await server.core.guard.look();
  expect(sent()).toEqual([{ pause: 1 }, { stop: 1 }]);
});

test('ends at once when the owner removes the printer', async () => {
  await turn(true);
  await pause();
  expect((await owner.json('DELETE', '/api/printers/Ender')).status).toBe(200);
  expect(server.core.guard.list()).toEqual([]);
  later(11);
  await server.core.guard.look();
  expect(sent()).toEqual([{ pause: 1 }]);
});

test('tells the owner at once when the pause does not work', async () => {
  await turn(true);
  printer.fault = 'ignores control';
  await expect(pause()).rejects.toThrow('does not report it yet');
  expect(notices).toMatchObject([{ title: expect.stringMatching(/^Look at .* now$/) }]);
  // The printer paused late. It still must not stay hot for ever.
  printer.status = { ...recorded, state: 5 };
  // The clock of a test stands still, and the printer needs a running one to give up.
  const pausedAt = new Date(Date.now() - 11 * 60_000).toISOString();
  server.core.db.update(guardedPrints).set({ pausedAt }).run();
  await server.core.guard.look();
  await server.core.guard.look();
  expect(notices.filter(({ body }) => body?.includes('could not stop'))).toHaveLength(1);
  printer.fault = 'none';
  await server.core.guard.look();
  expect(server.core.guard.list()).toEqual([]);
});

test('no agent turns it on, reads the settings or starts a check', async () => {
  for (const [method, path, content] of [
    ['POST', '/printers/Ender/guard', { on: true, file }],
    ['GET', '/settings', undefined],
    ['PATCH', '/settings', { developer: true }],
    ['POST', '/inspections', { printer: 'Ender' }],
    ['POST', '/inspections/x/again', {}],
    ['PATCH', '/inspections/x', { trouble: 'yes' }],
    ['GET', '/diagnostics', undefined],
  ] as const) {
    expect((await server.api(method, path, content)).status).toBe(403);
  }
  const agent = { id: 'x', name: 'x' };
  expect(() => actAs(agent, () => server.core.guard.begin('Ender', file))).toThrow(
    'Only the owner',
  );
  expect(server.core.guard.list()).toEqual([]);
});

test('the owner chooses what the notifications are about', async () => {
  const { core } = server;
  const choose = async (notifications: object) =>
    (await owner.json('PATCH', '/api/settings', { notifications })).body.notifications;
  const everything = { requests: true, finished: true, help: true, emergency: true, checks: true };
  const news = { printer: 'Ender', file: 'a.gcode', body: 'x' };
  const asked = { id: 'r', agent: 'Tester', expiresAt: new Date(Date.now() + 60_000).toJSON() };
  /** Lets every part of Seal tell something, and returns what arrives. */
  const arrives = async () => {
    notices = [];
    core.controlRequests.onAsked({ ...asked, title: 'Pause' } as never);
    core.printWatch.onNews({ ...news, title: 'finished', finished: true });
    core.printWatch.onNews({ ...news, title: 'help', finished: false });
    core.guard.onNews({ ...news, title: 'emergency' });
    core.inspections.onNews({ ...news, title: 'checks' });
    await Bun.sleep(5);
    return notices.map(({ title }) => title);
  };
  const asks = 'Tester wants to use your printer';
  expect(await arrives()).toEqual([asks, 'finished', 'help', 'emergency', 'checks']);
  expect(await choose({ finished: false })).toEqual({ ...everything, finished: false });
  expect(await arrives()).toEqual([asks, 'help', 'emergency', 'checks']);
  expect(await choose({ requests: false, emergency: false, finished: true })).toEqual({
    ...{ ...everything, requests: false, emergency: false },
  });
  expect(await arrives()).toEqual(['finished', 'help', 'checks']);
  expect(await choose({ help: false, checks: false, finished: false })).toMatchObject({
    help: false,
  });
  expect(await arrives()).toEqual([]);

  expect((await owner.json('PATCH', '/api/settings', { notifications: { x: true } })).status).toBe(
    400,
  );
  const change = { notifications: { finished: true } };
  expect((await server.api('PATCH', '/settings', change)).status).toBe(403);
  const log = core.audit.list().entries.map(({ subject }) => subject);
  expect(log).toContain('Notifications about the emergency pause off');
});

test('an emergency pause still ends in a stop when its notification is off', async () => {
  await owner.json('PATCH', '/api/settings', { notifications: { emergency: false } });
  await turn(true);
  await pause();
  later(11);
  await server.core.guard.look();
  expect(sent()).toEqual([{ pause: 1 }, { stop: 1 }]);
  expect(notices).toEqual([]);
});
