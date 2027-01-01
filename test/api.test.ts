import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { jobs, printers } from '../src/db/schema.ts';
import type { MachineInfo, SystemProfileIndex } from '../src/orca/system-profiles.ts';
import { Browser } from './browser.ts';
import { connect, URL_BASE } from './client.ts';
import { FakePrinter } from './fake-printer.ts';

const entry = { vendor: 'Creality', formerNames: [], compatiblePrinters: [] };
const KE: MachineInfo = {
  vendor: 'Creality',
  space: { x: [0, 220], y: [0, 220], height: 245 },
};
const INDEX: SystemProfileIndex = {
  profiles: [
    { ...entry, kind: 'machine', name: 'KE', ...KE },
    { ...entry, kind: 'process', name: 'Standard' },
    { ...entry, kind: 'filament', name: 'PLA 50% & more' },
  ],
  settings: { machine: [], process: [], filament: [] },
};
const PRINTER = { name: 'My Ender', host: '192.0.2.1', profile: 'KE', plate: 'Cool Plate' };
const OTHER = { ...PRINTER, name: 'Second', host: '192.0.2.2' };
const SHOWN = {
  connection: 'creality',
  serial: null,
  hasSecret: false,
  cameras: ['printer'],
  area: { x: 0, y: 30, width: 100, height: 70 },
  areaLive: false,
};
const SPOOL = { name: 'White', filamentProfile: 'PLA 50% & more', remainingGrams: 500 };
const job = (last: string, name: string) => ({
  id: `01a2b935-ce53-7357-8795-74b305ab589${last}`,
  status: 'done' as const,
  createdAt: '2026-12-01T10:00:00.000Z',
  profileCommit: 'abc',
  modelName: name,
  request: {
    ...{ modelId: 'm', printer: 'KE', process: 'Standard', filament: 'PLA 50% & more' },
    plate: 'Cool Plate' as const,
  },
  result: {
    ...{ orcaVersion: '2.5.5', modelSha256: 'abc', layerHeight: 0.2, filamentMillimeters: 800 },
    printSeconds: 60,
    filamentGrams: 2,
    nozzleTemperature: { firstLayer: 220, otherLayers: 220 },
    bedTemperature: { firstLayer: 55, otherLayers: 55 },
  },
});

let dir: string;
let printer: FakePrinter;
let server: Awaited<ReturnType<typeof connect>>;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'api-test-'));
  printer = new FakePrinter();
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(INDEX));
  await Bun.write(join(dir, 'data/printers.json'), JSON.stringify([PRINTER, OTHER]));
  const sliced = [job('1', 'old.stl'), job('2', 'new.stl')];
  for (const { id, modelName } of sliced) {
    await Bun.write(join(dir, 'data/jobs', id, modelName.replace('stl', 'gcode')), 'G28\n');
  }
  await Bun.write(join(dir, 'web/index.html'), '<title>Seal</title>');
  await Bun.write(join(dir, 'web/main-ABCD1234.js'), 'app');
  const [orca, data, web] = [join(dir, 'orca'), join(dir, 'data'), join(dir, 'web')];
  server = await connect(orca, data, () => printer.connect(), web);
  server.core.db.insert(jobs).values(sliced).run();
});
afterEach(async () => {
  printer.stop();
  await rm(dir, { recursive: true, force: true });
});

test('lists the newest job first', async () => {
  const { body } = await server.api('GET', '/jobs');
  expect(body.map((entry: { modelName: string }) => entry.modelName)).toEqual([
    'new.stl',
    'old.stl',
  ]);
});

const printersNow = async (browser: Browser) =>
  Promise.all(
    [PRINTER, OTHER].map(
      async ({ name }) =>
        (await browser.json('GET', `/api/printers/${encodeURIComponent(name)}`)).body,
    ),
  );

test('an agent changes the plate of one printer, but never sees or moves its address', async () => {
  const change = { plate: 'Textured PEI Plate' };
  expect((await server.api('PATCH', '/printers/My%20Ender', change)).status).toBe(200);
  const refused: [string, string, object?][] = [
    ['PATCH', '/printers/My%20Ender', { plate: 'Cool Plate', host: 'evil' }],
    ['PATCH', '/printers/My%20Ender', { name: 'Mine' }],
    ['GET', '/printers/My%20Ender'],
    ['POST', '/printers', { ...PRINTER, name: 'New', host: '192.0.2.3' }],
    ['POST', '/printers/test', { host: '192.0.2.3' }],
    ['DELETE', '/printers/My%20Ender'],
  ];
  for (const [method, path, content] of refused) {
    const { status } = await server.api(method, path, content);
    expect([method, path, status]).toEqual([method, path, 403]);
  }
  expect(await printersNow(await ownerBrowser())).toEqual([
    { ...PRINTER, ...SHOWN, ...change },
    { ...OTHER, ...SHOWN },
  ]);
  const { body } = await server.api('GET', '/printers');
  expect(body[0]).toMatchObject({ name: 'My Ender', online: true, status: { state: 'finished' } });
  expect(JSON.stringify(body)).not.toContain('192.0.2.1');
});

test('the owner adds, changes and removes a printer', async () => {
  const owner = await ownerBrowser();
  const names = async () =>
    (await owner.json('GET', '/api/printers')).body.map((p: { name: string }) => p.name);
  const added = { ...PRINTER, name: 'Büro / 2', host: 'ender.local' };
  expect((await owner.json('POST', '/api/printers', added)).status).toBe(200);
  expect(await names()).toEqual(['My Ender', 'Second', 'Büro / 2']);
  const path = `/api/printers/${encodeURIComponent(added.name)}`;

  const wrong: [string, object, string][] = [
    ['POST', added, 'already'],
    ['POST', { ...added, name: 'New', host: 'ENDER.local' }, 'has this address'],
    ['POST', { ...added, name: 'New', host: 'http://192.0.2.9/' }, 'only the address'],
    ['POST', { ...added, name: 'New', host: '192.0.2.9', profile: 'Unknown' }, 'Unknown'],
    ['PATCH', { name: 'Second' }, 'already'],
    ['PATCH', { host: OTHER.host }, 'has this address'],
  ];
  for (const [method, content, message] of wrong) {
    const to = method === 'POST' ? '/api/printers' : path;
    const { status, body } = await owner.json(method, to, content);
    expect([content, status, body.error]).toEqual([content, 400, expect.stringContaining(message)]);
  }

  expect((await owner.json('PATCH', path, { name: 'Office' })).status).toBe(200);
  expect((await owner.json('GET', '/api/printers/Office')).body).toEqual({
    ...{ ...added, ...SHOWN },
    name: 'Office',
  });
  expect((await owner.json('DELETE', '/api/printers/Office')).status).toBe(200);
  expect(await names()).toEqual(['My Ender', 'Second']);
  expect(await printersNow(owner)).toEqual([PRINTER, OTHER].map((p) => ({ ...p, ...SHOWN })));
  const { entries } = (await owner.json('GET', '/api/security/audit')).body;
  expect(entries.slice(0, 3).map((e: Record<string, string>) => [e.action, e.subject])).toEqual([
    ['printer-removed', 'Office'],
    ['printer-changed', 'Office, before Büro / 2'],
    ['printer-added', 'Büro / 2'],
  ]);
});

test('tells whether the right kind of printer answers, without touching it', async () => {
  const owner = await ownerBrowser();
  const look = () => owner.json('POST', '/api/printers/test', { host: '192.0.2.3' });
  expect(await look()).toMatchObject({
    status: 200,
    body: { model: 'Ender-3 V3 KE', status: { state: 'finished', camera: true } },
  });
  printer.model = 'K1';
  expect(await look()).toMatchObject({
    status: 502,
    body: { error: expect.stringContaining('K1') },
  });
  expect(printer.commands).toEqual([]);
  printer.stop();
  expect((await look()).status).toBe(502);
});

test('shows the camera to the page and to agents, once for all who watch', async () => {
  const look = () => server.request('/api/printers/My%20Ender/photo');
  const [first, second] = await Promise.all([look(), look()]);
  expect(first.headers.get('Content-Type')).toBe('image/jpeg');
  expect(await first.bytes()).toEqual(printer.photo as Uint8Array<ArrayBuffer>);
  expect(await second.bytes()).toEqual(printer.photo as Uint8Array<ArrayBuffer>);
  expect(printer.photosTaken).toBe(1);

  await Bun.sleep(200);
  const ask = (name: string) =>
    server.client.callTool({ name: 'get_camera_photo', arguments: { printer: name } });
  const { content } = await ask('My Ender');
  expect(content[2]).toMatchObject({ type: 'image', data: '/9j/4AECAw==', mimeType: 'image/jpeg' });
  expect(printer.photosTaken).toBe(2);
  expect((await ask('Nobody')).isError).toBe(true);
  expect(printer.commands).toEqual([]);

  await Bun.sleep(200);
  printer.photo = new TextEncoder().encode('<html>');
  expect((await look()).status).toBe(502);
  await Bun.sleep(200);
  printer.photo = undefined;
  expect((await look()).status).toBe(502);
  expect((await ask('My Ender')).isError).toBe(true);
});

test('adds and corrects spools', async () => {
  const { body: white } = await server.api('POST', '/spools', SPOOL);
  await server.api('POST', '/spools', { ...SPOOL, name: 'Black' });
  const changed = await server.api('PATCH', `/spools/${white.id}`, { remainingGrams: 320 });
  expect(changed.body).toEqual({ ...white, remainingGrams: 320 });
  const { body } = await server.api('GET', '/spools');
  expect(body.map((s: { remainingGrams: number }) => s.remainingGrams)).toEqual([320, 500]);
  expect((await server.api('POST', '/spools', { ...SPOOL, remainingGrams: -1 })).status).toBe(400);
  expect((await server.api('PATCH', `/spools/${white.id}`, { prints: [] })).status).toBe(400);
});

async function ownerBrowser() {
  const owner = new Browser(server.anonymous, URL_BASE);
  await server.owner.choosePassword('correct horse battery');
  await owner.json('POST', '/api/session', { password: 'correct horse battery' });
  return owner;
}

test('prints only for the owner, with the code of the first answer', async () => {
  const { body: spool } = await server.api('POST', '/spools', SPOOL);
  const print = { jobId: job('1', '').id, printer: 'My Ender', spoolId: spool.id };
  // An agent cannot print, with or without a code.
  expect((await server.api('POST', '/prints', print)).status).toBe(403);
  expect((await server.api('POST', '/prints', { ...print, confirmationCode: 'x' })).status).toBe(
    403,
  );

  const owner = await ownerBrowser();
  const { body: plan } = await owner.json('POST', '/api/prints', print);
  expect(plan).toMatchObject({ started: false });
  expect(printer.commands).toEqual([]);

  const { confirmationCode } = plan;
  const wrong = await owner.json('POST', '/api/prints', { ...print, confirmationCode: 'x' });
  expect(wrong.status).toBe(400);
  const started = await owner.json('POST', '/api/prints', { ...print, confirmationCode });
  expect(started.body).toMatchObject({ started: true, spool: { remainingGrams: 498 } });
  expect([...printer.uploads.keys()]).toEqual(['old-05ab5891.gcode']);
});

test('several open pages share one connection to the printer', async () => {
  server.core.db.delete(printers).where(eq(printers.name, OTHER.name)).run();
  let connections = 0;
  const shared = await connect(join(dir, 'orca'), join(dir, 'data'), () => {
    connections++;
    return printer.connect();
  });
  const pages = await Promise.all([1, 2, 3].map(() => shared.api('GET', '/printers')));
  expect(pages.map(({ body }) => body[0].online)).toEqual([true, true, true]);
  expect(connections).toBe(1);
});

test('says when the printer cannot be reached', async () => {
  const { body: spool } = await server.api('POST', '/spools', SPOOL);
  printer.stop();
  const print = { jobId: job('1', '').id, printer: 'My Ender', spoolId: spool.id };
  expect(await (await ownerBrowser()).json('POST', '/api/prints', print)).toMatchObject({
    status: 502,
    body: { error: expect.stringContaining('The printer') },
  });
});

test('finds profiles whose names need escaping', async () => {
  const name = encodeURIComponent('PLA 50% & more');
  expect((await server.api('GET', '/profiles/filament?search=pla')).body.total).toBe(1);
  expect((await server.api('GET', `/profiles/filament/${name}/history`)).body).toEqual([]);
  expect((await server.api('GET', '/profiles/spool')).status).toBe(400);
});

test('refuses changes from other sites and forms', async () => {
  const send = (headers: Record<string, string>) =>
    server.request('/api/spools', { method: 'POST', headers, body: JSON.stringify(SPOOL) });
  const json = { 'Content-Type': 'application/json' };
  expect((await send({ ...json, Origin: 'http://evil.example' })).status).toBe(403);
  expect((await send({ ...json, Host: 'evil.example' })).status).toBe(403);
  expect((await send({ 'Content-Type': 'text/plain' })).status).toBe(400);
  expect((await send({ ...json, Origin: 'http://seal.test:8765' })).status).toBe(200);
});

test('serves the web interface without hiding what is missing', async () => {
  const get = async (path: string) => {
    const response = await server.request(path);
    return [response.status, await response.text()] as const;
  };
  expect(await get('/')).toEqual([200, '<title>Seal</title>']);
  expect(await get(`/jobs/${job('1', '').id}`)).toEqual([200, '<title>Seal</title>']);
  expect(await get('/main-ABCD1234.js')).toEqual([200, 'app']);
  expect((await get('/missing.js'))[0]).toBe(404);
  const open = { headers: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } };
  const profile = await server.request('/profiles/filament/My%20PLA%20v1.2', open);
  expect([profile.status, await profile.text()]).toEqual([200, '<title>Seal</title>']);
  expect((await server.request('/api/missing.js', open)).status).toBe(404);
  expect((await get('/api/missing'))[0]).toBe(404);
  expect((await get('/%2e%2e/data/printers.json'))[0]).toBe(404);
  expect((await get('/..%2fdata%2fprinters.json'))[0]).toBe(404);
  expect(await get(`/jobs/${job('1', '').id}/gcode`)).toEqual([200, 'G28\n']);
});

test('the page runs no code from elsewhere', async () => {
  const policy = (await server.request('/')).headers.get('Content-Security-Policy');
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
});

test('sends compressed files to browsers that take them', async () => {
  const web = join(dir, 'web');
  await Bun.write(join(web, 'main-ABCD1234.js.br'), 'brotli');
  await Bun.write(join(web, 'main-ABCD1234.js.gz'), 'gzip');
  const get = async (accepts: string, path = '/main-ABCD1234.js') => {
    const { headers } = await server.request(path, { headers: { 'Accept-Encoding': accepts } });
    return [headers.get('Content-Encoding'), headers.get('Content-Type')?.split(';')[0]];
  };
  expect(await get('gzip, deflate, br')).toEqual(['br', 'text/javascript']);
  expect(await get('gzip, br;q=0')).toEqual(['gzip', 'text/javascript']);
  expect(await get('')).toEqual([null, 'text/javascript']);
  expect(await get('br', '/')).toEqual([null, 'text/html']);
});
