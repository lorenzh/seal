import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Browser } from './browser.ts';
import { connect, PUBLIC_URL } from './client.ts';
import { FakePrinter } from './fake-printer.ts';
import recorded from './fixtures/printer-status.json';

const PASSWORD = 'correct horse battery';
const DEVICE = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  keys: { p256dh: 'p', auth: 'a' },
};
const POSITION = { x: 110, y: 100, z: 50 };

let dir: string;
let printer: FakePrinter;
let server: Awaited<ReturnType<typeof connect>>;
let owner: Browser;
let notices: Record<string, string>[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'control-request-test-'));
  printer = new FakePrinter();
  notices = [];
  const machine = {
    ...{ kind: 'machine', name: 'KE', formerNames: [], compatiblePrinters: [] },
    ...{ vendor: 'Creality', space: { x: [0, 220], y: [0, 220], height: 245 } },
  };
  const index = { profiles: [machine], settings: { machine: [], process: [], filament: [] } };
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(index));
  const ender = { name: 'Ender', host: '192.0.2.1', profile: 'KE', plate: 'Cool Plate' };
  await Bun.write(join(dir, 'data/printers.json'), JSON.stringify([ender]));
  server = await connect(
    join(dir, 'orca'),
    join(dir, 'data'),
    () => printer.connect(),
    undefined,
    async (_, payload) => {
      notices.push(JSON.parse(String(payload)));
      return { statusCode: 201, body: '', headers: {} };
    },
  );
  owner = new Browser(server.anonymous, PUBLIC_URL);
  await server.owner.choosePassword(PASSWORD);
  await owner.json('POST', '/api/session', { password: PASSWORD });
});
afterEach(async () => {
  setSystemTime();
  printer.stop();
  await rm(dir, { recursive: true, force: true });
});

const ask = (action: string, position?: object) =>
  server.call('control_printer', { printer: 'Ender', action, ...(position && { position }) });
const confirm = (id: string, proof: object = { password: PASSWORD }) =>
  owner.json('POST', '/api/security/controls/confirm', { id, proof });
const sent = () =>
  printer.commands.filter(({ method }) => method === 'set').map(({ params }) => params);

test('an agent pauses, resumes and stops only with the proof of the owner', async () => {
  printer.status = { ...recorded };
  for (const [action, command] of [
    ['pause', { pause: 1 }],
    ['resume', { pause: 0 }],
    ['stop', { stop: 1 }],
  ] as const) {
    const before = sent().length;
    const asked = await ask(action);
    expect(asked).toMatchObject({ state: 'waiting' });
    expect(asked.confirmAt).toBe(`http://slicer.test:8765/controls/${asked.id}`);
    expect((await ask(action)).id).toBe(asked.id);
    expect((await confirm(asked.id, { password: 'wrong' })).status).toBe(400);
    expect((await confirm(asked.id, {})).status).toBe(400);
    expect(sent()).toHaveLength(before);

    const waiting = server.call('get_control_request', { id: asked.id });
    const answers = await Promise.all([1, 2].map(() => confirm(asked.id)));
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
    expect(await waiting).toMatchObject({ state: 'started' });
    expect(sent().slice(before)).toEqual([command]);
  }
  const { entries } = server.core.audit.list();
  expect(entries.find(({ action }) => action === 'print-stopped')).toMatchObject({
    ...{ agent: null, subject: 'part on Ender, asked by Tester' },
  });
  expect(entries.find(({ action }) => action === 'control-asked')).toMatchObject({
    ...{ agent: 'Tester', subject: 'Stop part on Ender' },
  });
});

test('no agent answers for the owner, and a print is no control', async () => {
  printer.status = { ...recorded };
  const { id } = await ask('stop');
  for (const [method, path] of [
    ['GET', ''],
    ['POST', '/confirm'],
    ['POST', '/refuse'],
  ] as const) {
    const content = method === 'POST' ? { id, proof: { password: PASSWORD } } : undefined;
    expect((await server.api(method, `/security/controls${path}`, content)).status).toBe(401);
  }
  const direct = { action: 'stop', file: 'part.gcode' };
  expect((await server.api('POST', '/printers/Ender/control', direct)).status).toBe(403);
  const asPrint = { id, proof: { password: PASSWORD } };
  expect((await owner.json('POST', '/api/security/prints/confirm', asPrint)).status).toBe(400);
  await expect(server.call('get_print_request', { id })).rejects.toThrow('not known');
  expect(sent()).toEqual([]);
});

test('refuses what does not fit the printer now', async () => {
  await expect(ask('stop')).rejects.toThrow('The printer is finished');
  await expect(ask('move')).rejects.toThrow('position');
  await expect(ask('move', { ...POSITION, z: 0 })).rejects.toThrow();
  printer.status = { ...recorded };
  await expect(ask('resume')).rejects.toThrow('The printer is printing');
  await expect(ask('move', POSITION)).rejects.toThrow('not ready');
  await expect(ask('pause', POSITION)).rejects.toThrow('position');
});

test('moves the head once confirmed, but not when a print started since', async () => {
  const asked = await ask('move', POSITION);
  expect(asked.title).toBe('Move the head of Ender to X 110, Y 100, Z 50');
  expect((await confirm(asked.id)).status).toBe(200);
  expect(printer.status.curPosition).toBe('X:110.00 Y:100.00 Z:50.00');

  const late = await ask('move', { ...POSITION, x: 10 });
  printer.status = { ...recorded };
  expect((await confirm(late.id)).body.error).toContain('Nothing was sent');
  expect(await server.call('get_control_request', { id: late.id })).toMatchObject({
    ...{ state: 'failed', problem: expect.stringContaining('printing') },
  });
  expect(sent()).toHaveLength(1);
});

test('a yes for one print never stops the next one', async () => {
  printer.status = { ...recorded };
  const { id } = await ask('stop');
  printer.status = { ...recorded, printFileName: '/usr/data/other.gcode' };
  expect((await confirm(id)).body.error).toContain('another print');
  expect(sent()).toEqual([]);
});

test('ends when refused, too old, or when the agent is removed, and notifies once', async () => {
  await owner.json('POST', '/api/security/devices', { device: DEVICE, isNew: true });
  notices = [];
  printer.status = { ...recorded };
  const refused = await ask('pause');
  await ask('pause');
  expect(notices).toMatchObject([
    {
      ...{ title: 'Tester wants to use your printer', body: 'Pause part on Ender' },
      path: `/controls/${refused.id}`,
    },
  ]);
  await owner.json('POST', '/api/security/controls/refuse', { id: refused.id });
  expect((await confirm(refused.id)).body.error).toContain('refused');

  const old = await ask('pause');
  setSystemTime(new Date(Date.now() + 11 * 60_000));
  expect((await confirm(old.id)).body.error).toContain('expired');

  const last = await ask('pause');
  server.agents.remove(server.agents.list().find(({ name }) => name === 'Tester')?.id ?? '');
  expect((await confirm(last.id)).body.error).toContain('gone');
  expect(sent()).toEqual([]);
});
