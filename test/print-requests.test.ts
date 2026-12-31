import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actAs } from '../src/core/actor.ts';
import { jobs, session } from '../src/db/schema.ts';
import { Browser } from './browser.ts';
import { connect, PUBLIC_URL } from './client.ts';
import { FakePasskey } from './fake-passkey.ts';
import { FakePrinter } from './fake-printer.ts';
import recorded from './fixtures/printer-status.json';
import { codeNow } from './totp.ts';

const PASSWORD = 'correct horse battery';
const JOB_ID = '01a2b935-ce53-7357-8795-74b305ab5897';
const PLATE = 'Textured PEI Plate' as const;
const JOB = {
  id: JOB_ID,
  status: 'done' as const,
  createdAt: '2026-12-01T10:00:00.000Z',
  profileCommit: 'abc',
  modelName: 'part.stl',
  request: { modelId: 'm', printer: 'KE', process: 'S', filament: 'PLA', plate: PLATE },
  result: {
    ...{ orcaVersion: '2.5.5', modelSha256: 'abc', layerHeight: 0.2, filamentMillimeters: 800 },
    ...{ printSeconds: 448, filamentGrams: 2 },
    nozzleTemperature: { firstLayer: 220, otherLayers: 210 },
    bedTemperature: { firstLayer: 55, otherLayers: 55 },
  },
};
const DEVICE = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  keys: { p256dh: 'p', auth: 'a' },
};

let dir: string;
let printer: FakePrinter;
let server: Awaited<ReturnType<typeof connect>>;
let owner: Browser;
let print: { jobId: string; printer: string; spoolId: string };
let sent: { endpoint: string; notice: Record<string, string>; options: object }[];
let pushFails: number | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'request-test-'));
  printer = new FakePrinter();
  sent = [];
  pushFails = undefined;
  const profile = (kind: string, name: string) => ({
    ...{ kind, name, formerNames: [], compatiblePrinters: [] },
  });
  const index = {
    profiles: [profile('machine', 'KE'), profile('process', 'S'), profile('filament', 'PLA')],
    settings: { machine: [], process: [], filament: [] },
  };
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(index));
  const ender = { name: 'Ender', host: '192.0.2.1', profile: 'KE', plate: PLATE };
  await Bun.write(join(dir, 'data/printers.json'), JSON.stringify([ender]));
  await Bun.write(join(dir, 'data/jobs', JOB_ID, 'part.gcode'), 'G28\n');
  server = await connect(
    join(dir, 'orca'),
    join(dir, 'data'),
    () => printer.connect(),
    undefined,
    async ({ endpoint }, payload, options) => {
      if (pushFails) throw Object.assign(new Error('refused'), { statusCode: pushFails });
      sent.push({ endpoint, notice: JSON.parse(String(payload)), options: options ?? {} });
      return { statusCode: 201, body: '', headers: {} };
    },
  );
  server.core.db.insert(jobs).values(JOB).run();
  const spool = { name: 'White', filamentProfile: 'PLA', remainingGrams: 500 };
  const spoolId = (await server.call('save_spool', spool)).id;
  print = { jobId: JOB_ID, printer: 'Ender', spoolId };
  owner = new Browser(server.anonymous, PUBLIC_URL);
  await server.owner.choosePassword(PASSWORD);
  await owner.json('POST', '/api/session', { password: PASSWORD });
});
afterEach(async () => {
  setSystemTime();
  printer.stop();
  await rm(dir, { recursive: true, force: true });
});

const ask = (changes = {}) => server.call('start_print', { ...print, ...changes });
const confirm = (id: string, proof: object, browser = owner) =>
  browser.json('POST', '/api/security/prints/confirm', { id, proof });
const requests = async () => (await owner.json('GET', '/api/security/prints')).body;
const starts = () => printer.commands.filter(({ method }) => method === 'set').length;
const later = (ms: number) => setSystemTime(new Date(Date.now() + ms));

async function turnOnCodes(): Promise<string> {
  const { body } = await owner.json('POST', '/api/security/two-factor', { password: PASSWORD });
  const code = codeNow(body.secret);
  expect((await owner.json('POST', '/api/security/two-factor/confirm', { code })).status).toBe(200);
  later(60_000);
  return body.secret;
}
async function addPasskey(): Promise<FakePasskey> {
  const passkey = new FakePasskey(PUBLIC_URL);
  const { body } = await owner.json('POST', '/api/security/passkeys/options', {
    password: PASSWORD,
  });
  const content = { response: passkey.register(body.challenge), name: 'Phone' };
  expect((await owner.json('POST', '/api/security/passkeys', content)).status).toBe(200);
  return passkey;
}

test('an agent asks, and only the confirmed print starts', async () => {
  const asked = await ask();
  expect(asked).toMatchObject({ state: 'waiting', title: 'part.stl on Ender' });
  expect(asked.confirmAt).toBe(`http://seal.test:8765/prints/${asked.id}`);
  expect(await requests()).toMatchObject({
    requests: [{ id: asked.id, agent: 'Tester', ...print, state: 'waiting' }],
    prove: ['password'],
  });
  expect((await confirm(asked.id, { password: 'wrong' })).status).toBe(400);
  expect(starts()).toBe(0);

  const waiting = server.call('get_print_request', { id: asked.id });
  const answers = await Promise.all([1, 2].map(() => confirm(asked.id, { password: PASSWORD })));
  expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
  expect(await waiting).toMatchObject({ state: 'started' });
  expect(starts()).toBe(1);
  expect((await confirm(asked.id, { password: PASSWORD })).status).toBe(400);
  const { entries } = server.core.audit.list();
  const [started] = entries.filter(({ action }) => action === 'print-started');
  expect(started).toMatchObject({ agent: null, subject: 'part.stl on Ender, asked by Tester' });
  expect(entries.find(({ action }) => action === 'print-asked')).toMatchObject({ agent: 'Tester' });
});

test('no agent answers for the owner', async () => {
  const { id } = await ask();
  for (const [method, path] of [
    ['GET', ''],
    ['POST', '/confirm'],
    ['POST', '/refuse'],
    ['POST', '/passkey'],
  ] as const) {
    const content = method === 'POST' ? { id, proof: { password: PASSWORD } } : undefined;
    const { status } = await server.api(method, `/security/prints${path}`, content);
    expect([path, status]).toEqual([path, 401]);
  }
  // The code of the owner's own way to print means nothing here.
  expect(await ask({ confirmationCode: 'x' })).toMatchObject({ id, state: 'waiting' });
  expect(starts()).toBe(0);
  // Another agent does not see it.
  const other = server.agents.addKey('Other');
  const response = await server.anonymous('/mcp', {
    method: 'POST',
    headers: {
      ...{ Authorization: `Bearer ${other}`, 'Content-Type': 'application/json' },
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      ...{ jsonrpc: '2.0', id: 1, method: 'tools/call' },
      params: { name: 'get_print_request', arguments: { id } },
    }),
  });
  expect(await response.text()).toContain('not known');
});

test('with codes on, a fresh code is needed and guessing is locked', async () => {
  const idle = printer.status;
  const secret = await turnOnCodes();
  const { id } = await ask();
  expect((await requests()).prove).toEqual(['code']);
  expect((await confirm(id, { password: PASSWORD })).body.error).toContain('authenticator app');
  const code = codeNow(secret);
  expect((await confirm(id, { code })).status).toBe(200);
  expect(starts()).toBe(1);

  printer.status = idle;
  const next = await ask();
  expect((await confirm(next.id, { code })).body.error).toContain('used already');
  const wrong = codeNow(secret) === '000000' ? '111111' : '000000';
  for (let i = 0; i < 4; i++) await confirm(next.id, { code: wrong });
  later(60_000);
  const right = codeNow(secret);
  expect((await confirm(next.id, { code: right })).body.error).toContain('Too many wrong codes');
  later(15 * 60_000);
  expect((await confirm(next.id, { code: codeNow(secret) })).status).toBe(200);
});

test('a passkey confirms without leaving another sign-in behind', async () => {
  const idle = printer.status;
  const passkey = await addPasskey();
  const { id } = await ask();
  expect((await requests()).prove).toEqual(['passkey', 'password']);
  const sessions = () => server.core.db.select().from(session).all().length;
  const before = sessions();
  const { body } = await owner.json('POST', '/api/security/prints/passkey', {});
  const answer = passkey.signIn(body.challenge);
  expect((await confirm(id, { passkey: answer })).status).toBe(200);
  expect(sessions()).toBe(before);
  expect((await owner.fetch('GET', '/api/spools')).status).toBe(200);
  // The same answer does not work twice.
  printer.status = idle;
  const next = await ask();
  expect((await confirm(next.id, { passkey: answer })).status).toBe(400);
  expect(starts()).toBe(1);
});

test('keeps waiting while the printer is busy, but not after a failed start', async () => {
  const idle = printer.status;
  const { id } = await ask();
  printer.status = { ...recorded };
  expect((await confirm(id, { password: PASSWORD })).body.error).toContain('not ready');
  expect((await requests()).requests[0].state).toBe('waiting');
  printer.status = idle;
  printer.fault = 'loses upload';
  expect((await confirm(id, { password: PASSWORD })).status).toBe(502);
  expect(await server.call('get_print_request', { id })).toMatchObject({
    state: 'failed',
    problem: expect.stringContaining('Nothing was started'),
  });
  expect((await confirm(id, { password: PASSWORD })).body.error).toContain('failed already');
});

test('a request ends when refused, too old, or when the agent is removed', async () => {
  const refused = await ask();
  expect((await owner.json('POST', '/api/security/prints/refuse', refused)).status).toBe(400);
  await owner.json('POST', '/api/security/prints/refuse', { id: refused.id });
  expect((await confirm(refused.id, { password: PASSWORD })).body.error).toContain('refused');

  const old = await ask();
  later(31 * 60_000);
  expect((await confirm(old.id, { password: PASSWORD })).body.error).toContain('expired');
  expect(await server.call('get_print_request', { id: old.id })).toMatchObject({
    state: 'expired',
  });

  const last = await ask();
  const agentId = server.agents.list().find(({ name }) => name === 'Tester')?.id ?? '';
  server.agents.remove(agentId);
  expect((await confirm(last.id, { password: PASSWORD })).body.error).toContain('gone');
  await expect(ask()).rejects.toThrow();
  expect(starts()).toBe(0);
});

test('notifies when a print is finished, and opens the printer', async () => {
  await owner.json('POST', '/api/security/devices', { device: DEVICE, isNew: true });
  sent = [];
  const see = async (status: object) => {
    printer.status = { ...printer.status, ...status };
    later(6_000);
    await server.core.printWatch.look();
  };
  await see({ state: 1, deviceState: 1, printFileName: '/x/part-05ab5897.gcode' });
  expect(sent).toEqual([]);
  await see({ state: 2, deviceState: 0 });
  expect(sent).toMatchObject([
    { endpoint: DEVICE.endpoint, notice: { title: 'part is finished', path: '/printer' } },
  ]);
});

test('notifies every device once per request', async () => {
  const add = (device: object, isNew = false) =>
    owner.json('POST', '/api/security/devices', { device, isNew });
  expect((await add(DEVICE, true)).status).toBe(200);
  expect(sent).toMatchObject([{ notice: { body: 'Notifications work on this device' } }]);
  sent = [];

  const asked = await ask();
  expect((await ask()).id).toBe(asked.id);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    endpoint: DEVICE.endpoint,
    notice: {
      ...{ title: 'Tester wants to print', body: 'part.stl on Ender' },
      path: `/prints/${asked.id}`,
    },
    options: { urgency: 'high', vapidDetails: { subject: PUBLIC_URL } },
  });
  for (let i = 0; i < 4; i++) {
    const spool = { name: `Spool ${i}`, filamentProfile: 'PLA', remainingGrams: 100 };
    await ask({ spoolId: (await server.call('save_spool', spool)).id });
  }
  const spool = { name: 'More', filamentProfile: 'PLA', remainingGrams: 100 };
  const { id: spoolId } = await server.call('save_spool', spool);
  await expect(ask({ spoolId })).rejects.toThrow('Too many');
  expect(sent).toHaveLength(5);

  // The service says that the device is gone.
  pushFails = 410;
  await owner.json('POST', '/api/security/prints/refuse', { id: asked.id });
  await ask();
  await Bun.sleep(10);
  pushFails = undefined;
  const { requests: open } = await requests();
  await owner.json('POST', '/api/security/prints/refuse', { id: open[0].id });
  await ask();
  expect(sent).toHaveLength(5);
  const { body: log } = await owner.json('GET', '/api/security/audit');
  expect(log.entries.filter((e: { action: string }) => e.action === 'device-lost')).toHaveLength(1);

  // The browser still has the old address. Only a new one brings notifications back.
  expect((await add(DEVICE)).body).toEqual({ known: false });
  const endpoint = `${DEVICE.endpoint}-new`;
  expect((await add({ ...DEVICE, endpoint }, true)).body).toEqual({ known: true });
  expect((await add({ ...DEVICE, endpoint })).body).toEqual({ known: true });
  expect(sent.slice(5)).toMatchObject([{ endpoint, notice: { id: 'hello' } }]);
});

test('sends nothing to addresses that are no push service', async () => {
  for (const endpoint of [
    'http://fcm.googleapis.com/x',
    'https://192.168.0.1/x',
    'https://fcm.googleapis.com.evil.example/x',
    'https://fcm.googleapis.com:8443/x',
    'https://evil.example/fcm.googleapis.com',
    'x',
  ]) {
    const content = { device: { ...DEVICE, endpoint }, isNew: true };
    const { status } = await owner.json('POST', '/api/security/devices', content);
    expect([endpoint, status]).toEqual([endpoint, 400]);
  }
  expect(sent).toEqual([]);
  expect((await stat(join(dir, 'data/push-keys.json'))).mode & 0o777).toBe(0o600);
});

test('the emergency pause is on only for the print that the owner chose it for', async () => {
  const idle = printer.status;
  const chosen = await ask();
  const content = { id: chosen.id, proof: { password: PASSWORD }, guarded: true };
  const { body } = await owner.json('POST', '/api/security/prints/confirm', content);
  expect(server.core.guard.list()).toEqual([
    { printer: 'Ender', file: body.file, forAgents: true },
  ]);

  // The same job again has the same file name. What an agent says about it does not count.
  printer.status = idle;
  later(10_000);
  const again = await confirm((await ask({ guarded: true })).id, { password: PASSWORD });
  expect(again.body.file).toBe(body.file);
  expect(server.core.guard.list()).toEqual([]);
});

test('a print that starts takes over the heat', async () => {
  const { heating } = server.core;
  await actAs('owner', () => heating.heat('Ender', { nozzle: 220 }));
  expect(heating.list()).toHaveLength(1);
  const { confirmationCode } = (await server.print(print)) as { confirmationCode: string };
  await server.print({ ...print, confirmationCode });
  expect(printer.status.state).toBe(1);
  expect(heating.list()).toEqual([]);
});

test('finishes a start that is on its way before the server stops, and begins no other', async () => {
  const { prints } = server.core;
  const { confirmationCode } = (await server.print(print)) as { confirmationCode: string };
  let done = false;
  const starting = server.print({ ...print, confirmationCode }).then(() => {
    done = true;
  });
  const closed = prints.close().then(() => done);
  await starting;
  expect(await closed).toBe(true);
  expect(starts()).toBe(1);
  expect((await server.call('list_spools', {}))[0].remainingGrams).toBe(498);
  await expect(prints.inTurn('Ender', async () => 'started')).rejects.toThrow('restarting');
});
