import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Access } from '../src/core/access.ts';
import type { SystemProfileIndex } from '../src/orca/system-profiles.ts';
import { connect, PUBLIC_URL } from './client.ts';

const INDEX: SystemProfileIndex = {
  profiles: [],
  settings: { machine: [], process: [], filament: [] },
};
const PASSWORD = 'correct horse battery';
const DAY_MS = 24 * 60 * 60 * 1000;

let dir: string;
let server: Awaited<ReturnType<typeof connect>>;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'access-test-'));
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(INDEX));
  await Bun.write(join(dir, 'web/index.html'), '<title>slicer</title>');
  server = await connect(join(dir, 'orca'), join(dir, 'data'), undefined, join(dir, 'web'));
});
afterEach(async () => {
  setSystemTime();
  await rm(dir, { recursive: true, force: true });
});

const session = (content: object, headers: Record<string, string> = {}) =>
  server.anonymous('/api/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(content),
  });
const setUp = () => session({ setupCode: server.access.setupCode, password: PASSWORD });
const cookieOf = (response: Response) =>
  (response.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';
const statusWith = async (headers: Record<string, string>, path = '/api/spools') =>
  (await server.anonymous(path, { headers })).status;

test('answers nothing private without a login', async () => {
  await setUp();
  const id = crypto.randomUUID();
  const requests: [string, string][] = [
    ['GET', '/api/printers'],
    ['GET', '/api/printers/KE/photo'],
    ['GET', '/api/jobs'],
    ['POST', '/api/prints'],
    ['PATCH', '/api/printers/KE'],
    ['PUT', '/api/profiles/filament/PLA'],
    ['GET', `/api/calibrations/${id}/photos/a.jpg`],
    ['GET', '/api/unknown'],
    ['POST', '/mcp'],
    ['GET', '/mcp'],
    ['POST', '/models?name=a.stl'],
    ['GET', `/models/${id}`],
    ['GET', `/models/${id}/preview.png`],
    ['GET', `/jobs/${id}/gcode`],
  ];
  for (const [method, path] of requests) {
    const response = await server.anonymous(path, { method });
    expect([method, path, response.status]).toEqual([method, path, 401]);
  }
  // The page itself holds nothing private, and it shows the login.
  expect((await server.anonymous(`/jobs/${id}`)).status).toBe(200);
  expect((await server.anonymous('/.well-known/oauth-protected-resource')).status).toBe(404);
});

test('does not serve private data under another spelling of a path', async () => {
  for (const path of ['/%61pi/spools', '//api/spools', '/x/../api/spools', '/API/spools']) {
    const response = await server.anonymous(path);
    const text = await response.text();
    expect([path, text.startsWith('[')]).toEqual([path, false]);
  }
});

test('lets only the reader of the log choose the first password', async () => {
  const state = async (headers = {}) =>
    (await (await server.anonymous('/api/session', { headers })).json()) as unknown;
  expect(await state()).toEqual({ state: 'new' });
  expect((await session({ setupCode: 'guess', password: PASSWORD })).status).toBe(400);
  expect((await session({ setupCode: server.access.setupCode, password: 'short' })).status).toBe(
    400,
  );
  expect(await state()).toEqual({ state: 'new' });

  const cookie = cookieOf(await setUp());
  expect(await state()).toEqual({ state: 'signed-out' });
  expect(await state({ Cookie: cookie })).toEqual({ state: 'signed-in' });

  // The code is worth nothing once there is a password.
  const again = await session({ setupCode: server.access.setupCode, password: 'another password' });
  expect(again.status).toBe(400);
  expect((await session({ password: 'another password' })).status).toBe(400);
});

test('signs in and out', async () => {
  await setUp();
  const wrong = await session({ password: `${PASSWORD}!` });
  expect([wrong.status, wrong.headers.get('Set-Cookie')]).toEqual([400, null]);

  const [phone, laptop] = [
    cookieOf(await session({ password: PASSWORD })),
    cookieOf(await session({ password: PASSWORD })),
  ];
  expect(await statusWith({ Cookie: phone })).toBe(200);
  await server.anonymous('/api/session', { method: 'DELETE', headers: { Cookie: phone } });
  expect(await statusWith({ Cookie: phone })).toBe(401);
  expect(await statusWith({ Cookie: laptop })).toBe(200);

  await server.access.reset();
  expect(await statusWith({ Cookie: laptop })).toBe(401);
});

test('protects the cookie, and sends it only over HTTPS on an HTTPS address', async () => {
  const home = (await setUp()).headers.get('Set-Cookie');
  expect(home).toContain('HttpOnly; SameSite=Lax');
  expect(home).not.toContain('Secure');
  const away = await session({ password: PASSWORD }, { Host: new URL(PUBLIC_URL).host });
  expect(away.headers.get('Set-Cookie')).toContain('HttpOnly; SameSite=Lax; Secure');
});

test('a login does not work from another website', async () => {
  const Cookie = cookieOf(await setUp());
  expect(await statusWith({ Cookie, Origin: 'https://evil.example' })).toBe(403);
  expect((await session({ password: PASSWORD }, { Origin: 'https://evil.example' })).status).toBe(
    403,
  );
});

test('forgets browsers that stay away, and keeps the ones in use', async () => {
  const Cookie = cookieOf(await setUp());
  const start = Date.now();
  setSystemTime(new Date(start + 20 * DAY_MS));
  expect(await statusWith({ Cookie })).toBe(200);
  setSystemTime(new Date(start + 45 * DAY_MS));
  expect(await statusWith({ Cookie })).toBe(200);
  setSystemTime(new Date(start + 80 * DAY_MS));
  expect(await statusWith({ Cookie })).toBe(401);
});

test('gives each agent a token that can be taken back', async () => {
  const claude = await server.access.addToken('claude');
  const codex = await server.access.addToken('codex');
  await expect(server.access.addToken('codex')).rejects.toThrow('already');
  expect(await statusWith({ Authorization: `Bearer ${claude}` })).toBe(200);
  expect(await statusWith({ Authorization: `Bearer ${claude}x` })).toBe(401);

  await server.access.removeToken('claude');
  expect(await statusWith({ Authorization: `Bearer ${claude}` })).toBe(401);
  expect(await statusWith({ Authorization: `Bearer ${codex}` })).toBe(200);
  await expect(server.access.removeToken('claude')).rejects.toThrow('no token');
});

test('a link from an agent opens one path for an hour', async () => {
  const { command } = await server.call('get_upload_command', { name: "it's.stl" });
  const url = /'(.+)'$/.exec(command)?.[1] ?? '';
  expect(url).toStartWith('http://slicer.test:8765/models?name=it%27s.stl&key=');
  const { pathname, search } = new URL(url);
  const upload = (path: string) => server.anonymous(path, { method: 'POST', body: 'solid x' });
  expect((await upload(`${pathname}${search}`)).status).toBe(201);

  const query = search.replace('?', '&');
  expect((await server.anonymous(`${pathname}${search}`)).status).toBe(401);
  expect((await upload(`/api/prints?${query}`)).status).toBe(401);
  expect((await server.anonymous(`/api/spools?${query}`)).status).toBe(401);
  // A later end does not fit the signature.
  const longer = search.replace('key=m', 'key=z');
  expect(longer).not.toBe(search);
  expect((await upload(`${pathname}${longer}`)).status).toBe(401);

  setSystemTime(new Date(Date.now() + 61 * 60 * 1000));
  expect((await upload(`${pathname}${search}`)).status).toBe(401);
});

test('slows down guessing and stores no secret as text', async () => {
  const slow = new Access(join(dir, 'slow.json'), 200);
  await slow.setUp(slow.setupCode, PASSWORD);
  const started = performance.now();
  const guesses = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) => slow.signIn(`guess ${i}`)),
  );
  const reasons = guesses.map((guess) =>
    guess.status === 'rejected' ? guess.reason.name : 'signed in',
  );
  expect(reasons.filter((name) => name === 'RequestError')).toHaveLength(5);
  expect(reasons.filter((name) => name === 'BusyError')).toHaveLength(3);
  expect(performance.now() - started).toBeGreaterThan(1_000);
  const opened = await slow.signIn(PASSWORD);

  const token = await slow.addToken('claude');
  const text = await Bun.file(join(dir, 'slow.json')).text();
  for (const secret of [PASSWORD, opened, token, slow.setupCode])
    expect(text).not.toContain(secret);
  expect((await stat(join(dir, 'slow.json'))).mode & 0o777).toBe(0o600);
});

test('reads no large login', async () => {
  const response = await session({ password: 'x'.repeat(5_000) });
  expect(response.status).toBe(400);
});
