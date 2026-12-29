import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SystemProfileIndex } from '../src/orca/system-profiles.ts';
import type { Access } from '../src/printer/connections.ts';
import { Browser } from './browser.ts';
import { connect, URL_BASE } from './client.ts';
import { FakeMoonraker } from './fake-moonraker.ts';
import { FakePrusaLink, PASSWORD } from './fake-prusalink.ts';

const machine = (name: string, vendor: string, size: number) => ({
  ...{ kind: 'machine' as const, name, formerNames: [], compatiblePrinters: [] },
  ...{ vendor, space: { x: [0, size], y: [0, size], height: size } as const },
});
const filament = (name: string, ...compatiblePrinters: string[]) => ({
  ...{ vendor: 'Any', kind: 'filament' as const, name, formerNames: [], compatiblePrinters },
});
const INDEX: SystemProfileIndex = {
  profiles: [
    ...[machine('Voron', 'Voron', 350), machine('MK4S', 'Prusa', 250), machine('A1', 'BBL', 256)],
    ...[filament('For Voron', 'Voron'), filament('For MK4S', 'MK4S'), filament('For A1', 'A1')],
  ],
  settings: { machine: [], process: [], filament: [] },
};
const PRUSA = {
  ...{ name: 'Prusa', connection: 'prusalink', host: '192.0.2.5', profile: 'MK4S' },
  ...{ plate: 'Textured PEI Plate', secret: PASSWORD },
};
const VORON = {
  ...{ name: 'Voron', connection: 'moonraker', host: '192.0.2.6', profile: 'Voron' },
  plate: 'Textured PEI Plate',
};
const BAMBU = {
  ...{ name: 'Bambu', connection: 'bambu', host: '192.0.2.7', profile: 'A1' },
  ...{ plate: 'Textured PEI Plate', secret: '12345678', serial: '01s00c123400001' },
};

let dir: string;
let prusa: FakePrusaLink;
let voron: FakeMoonraker;
let opened: Access[];
let server: Awaited<ReturnType<typeof connect>>;
let owner: Browser;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'printer-access-test-'));
  [prusa, voron, opened] = [new FakePrusaLink(), new FakeMoonraker(), []];
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(INDEX));
  server = await connect(join(dir, 'orca'), join(dir, 'data'), (access) => {
    opened.push(access);
    return access.connection === 'moonraker'
      ? voron.connect()
      : prusa.connect(access.secret ?? undefined);
  });
  const password = 'correct horse battery';
  await server.owner.choosePassword(password);
  owner = new Browser(server.anonymous, URL_BASE);
  await owner.json('POST', '/api/session', { password });
});
afterEach(async () => {
  prusa.stop();
  voron.stop();
  await rm(dir, { recursive: true, force: true });
});

const add = (printer: object) => owner.json('POST', '/api/printers', printer);

test('nobody gets the secret back, and agents do not even see that there is one', async () => {
  expect((await add(PRUSA)).body).toMatchObject({ name: 'Prusa', hasSecret: true });
  const seen = [
    (await owner.json('GET', '/api/printers/Prusa')).body,
    (await owner.json('GET', '/api/printers')).body,
    (await owner.json('GET', '/api/security/audit')).body,
    await server.call('list_printers', {}),
  ];
  expect(JSON.stringify(seen)).not.toContain(PASSWORD);
  const forAgents = JSON.stringify([
    await server.call('list_printers', {}),
    (await server.api('GET', '/printers')).body,
  ]);
  for (const word of [PASSWORD, PRUSA.host, 'ecret', 'erial']) {
    expect(forAgents).not.toContain(word);
  }
  for (const change of [{ secret: 'x' }, { connection: 'moonraker' }, { serial: 'x' }]) {
    expect((await server.api('PATCH', '/printers/Prusa', change)).status).toBe(403);
  }
  const elsewhere = { connection: 'prusalink', host: '192.0.2.66', name: 'Prusa' };
  expect((await server.api('POST', '/printers/test', elsewhere)).status).toBe(403);
});

test('tells agents where each printer can print and which ones slicer can move', async () => {
  await add(PRUSA);
  await add(VORON);
  const [first, second] = await server.call('list_printers', {});
  expect(first).toMatchObject({ online: true, space: { x: [0, 250], height: 250 } });
  expect(first.moveRange).toBeUndefined();
  expect(second.moveRange).toEqual({ x: [0, 350], y: [0, 350], z: [5, 345] });

  const move = { action: 'move', position: { x: 340, y: 10, z: 50 } };
  await expect(server.call('control_printer', { printer: 'Prusa', ...move })).rejects.toThrow(
    'cannot move the head',
  );
  expect(await server.call('control_printer', { printer: 'Voron', ...move })).toMatchObject({
    state: 'waiting',
  });
  const beyond = { ...move, position: { ...move.position, x: 351 } };
  await expect(server.call('control_printer', { printer: 'Voron', ...beyond })).rejects.toThrow(
    'X has to be between 0 and 350',
  );
});

test('keeps the secret while the owner edits, but never takes it to another connection', async () => {
  await add(PRUSA);
  const access = { connection: 'prusalink', host: '192.0.2.50', name: 'Prusa' };
  expect((await owner.json('POST', '/api/printers/test', access)).body).toMatchObject({
    ...{ model: 'a printer with PrusaLink', status: { state: 'idle' } },
  });
  expect((await owner.json('PATCH', '/api/printers/Prusa', { host: '192.0.2.50' })).status).toBe(
    200,
  );
  await server.call('list_printers', {});
  expect(opened.at(-1)).toMatchObject({ host: '192.0.2.50', secret: PASSWORD });

  opened = [];
  const other = { connection: 'moonraker', profile: 'Voron' };
  await owner.json('POST', '/api/printers/test', { ...access, connection: 'moonraker' });
  expect((await owner.json('PATCH', '/api/printers/Prusa', other)).status).toBe(200);
  await server.call('list_printers', {});
  expect(opened).toHaveLength(2);
  expect(JSON.stringify(opened)).not.toContain(PASSWORD);
  const back = await owner.json('PATCH', '/api/printers/Prusa', { connection: 'prusalink' });
  expect(back.body.error).toContain('Password');
});

test('says what is missing or cannot be', async () => {
  const wrong: [object, string][] = [
    [{ ...PRUSA, secret: '' }, 'PrusaLink needs this: Password'],
    [{ ...BAMBU, serial: undefined }, 'serial number'],
    [{ ...BAMBU, serial: '01S/+/#' }, 'serial number'],
    [{ ...BAMBU, profile: 'MK4S' }, 'not a machine profile for a Bambu Lab printer'],
    [{ ...BAMBU, host: '192.0.2.7:8883' }, 'only the address'],
    [{ ...VORON, host: '192.0.2.6:99999' }, 'only the address'],
    [{ ...VORON, host: '192.0.2.6:7125/path' }, 'only the address'],
  ];
  for (const [printer, message] of wrong) {
    const { status, body } = await add(printer);
    expect([printer, status, body.error]).toEqual([printer, 400, expect.stringContaining(message)]);
  }
  expect((await add({ ...VORON, connection: 'octoprint' })).status).toBe(400);
  expect((await add(BAMBU)).body).toMatchObject({ serial: '01S00C123400001', hasSecret: true });
});

test('one computer can have several printers, each on its own port', async () => {
  await add(VORON);
  const second = { ...VORON, name: 'Second' };
  for (const host of [VORON.host, `${VORON.host}:7125`]) {
    expect((await add({ ...second, host })).body.error).toContain('has this address already');
  }
  expect((await add({ ...second, host: `${VORON.host}:7126` })).status).toBe(200);
});

test('lists what fits one of several printers', async () => {
  const names = async (query: string) =>
    (await owner.json('GET', `/api/profiles/filament${query}`)).body.profiles
      .map(({ name }: { name: string }) => name)
      .sort();
  expect(await names('?printer=Voron')).toEqual(['For Voron']);
  expect(await names('?printer=Voron&printer=MK4S')).toEqual(['For MK4S', 'For Voron']);
  expect(await names('')).toHaveLength(3);
});

test('tells which connections there are, and with what they were tested', async () => {
  const { body } = await owner.json('GET', '/api/printer-connections');
  const tested = body.filter((c: { testedWith: string[] }) => c.testedWith.length > 0);
  expect(tested).toMatchObject([{ id: 'creality', testedWith: ['Ender-3 V3 KE'] }]);
  expect((await server.anonymous('/api/printer-connections')).status).toBe(401);
  expect(body).toHaveLength(5);
});
