import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Access } from '../src/core/access.ts';
import { totpCode, totpStep } from '../src/core/totp.ts';
import type { SystemProfileIndex } from '../src/orca/system-profiles.ts';
import { connect, PUBLIC_URL } from './client.ts';
import { FakePasskey } from './fake-passkey.ts';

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

const session = (content: object, headers: Record<string, string> = {}, path = '') =>
  server.anonymous(`/api/session${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(content),
  });
const setUp = (setupCode = server.access.setupCode, password = PASSWORD) =>
  session({ setupCode, password }, {}, '/setup');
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
    ((await (await server.anonymous('/api/session', { headers })).json()) as { state: string })
      .state;
  expect(await state()).toBe('new');
  expect((await setUp('guess')).status).toBe(400);
  expect((await setUp(undefined, 'short')).status).toBe(400);
  expect(await state()).toBe('new');

  const cookie = cookieOf(await setUp());
  expect(await state()).toBe('signed-out');
  expect(await state({ Cookie: cookie })).toBe('signed-in');

  // The code is worth nothing once there is a password.
  const again = await setUp(undefined, 'another password');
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
  if (opened === 'code-needed') throw new Error('There is no second factor');

  const token = await slow.addToken('claude');
  const text = await Bun.file(join(dir, 'slow.json')).text();
  for (const secret of [PASSWORD, opened.session, token, slow.setupCode])
    expect(text).not.toContain(secret);
  expect((await stat(join(dir, 'slow.json'))).mode & 0o777).toBe(0o600);
});

test('reads no large login', async () => {
  const response = await session({ password: 'x'.repeat(20_000) });
  expect(response.status).toBe(400);
});

/** Sends JSON as the signed-in owner. */
const asOwner = async (Cookie: string, path: string, content: object, origin?: string) => {
  const response = await server.anonymous(`/api${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie,
      ...(origin && { Host: new URL(origin).host, Origin: origin }),
    },
    body: JSON.stringify(content),
  });
  return { response, status: response.status, body: JSON.parse(await response.text()) };
};
const STEP_MS = 30_000;
const codeNow = (secret: string) => totpCode(secret, Math.floor(Date.now() / STEP_MS));

test('makes the codes of RFC 6238', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  // The RFC lists 8 digits, apps show the last 6.
  for (const [seconds, code] of [
    [59, '287082'],
    [1111111109, '081804'],
    [20000000000, '353130'],
  ] as const) {
    setSystemTime(new Date(seconds * 1000));
    expect(totpCode(secret, Math.floor(seconds / 30))).toBe(code);
    expect(totpStep(secret, code)).toBe(Math.floor(seconds / 30));
    setSystemTime(new Date((seconds + 90) * 1000));
    expect(totpStep(secret, code)).toBeUndefined();
  }
});

async function turnOnTwoFactor() {
  const Cookie = cookieOf(await setUp());
  expect((await asOwner(Cookie, '/security/two-factor', { password: 'wrong' })).status).toBe(400);
  const { secret, address } = (
    await asOwner(Cookie, '/security/two-factor', { password: PASSWORD })
  ).body;
  expect(address).toContain(`secret=${secret}`);
  // Showing the secret changes nothing yet.
  expect((await session({ password: PASSWORD })).headers.get('Set-Cookie')).toBeTruthy();
  const confirmed = await asOwner(Cookie, '/security/two-factor/confirm', {
    code: codeNow(secret),
  });
  return { Cookie, secret, recoveryCodes: confirmed.body.recoveryCodes as string[] };
}

test('asks for a code once the second factor is on, and takes each code once', async () => {
  const { Cookie, secret, recoveryCodes } = await turnOnTwoFactor();
  const missing = await session({ password: PASSWORD });
  expect([await missing.json(), missing.headers.get('Set-Cookie')]).toEqual([
    { state: 'code-needed' },
    null,
  ]);
  // A wrong password does not tell that a code is needed.
  expect((await session({ password: 'wrong', code: codeNow(secret) })).status).toBe(400);
  // The code that turned it on is used up.
  expect((await session({ password: PASSWORD, code: codeNow(secret) })).status).toBe(400);

  setSystemTime(new Date(Date.now() + STEP_MS));
  const code = codeNow(secret);
  expect((await session({ password: PASSWORD, code })).status).toBe(200);
  expect((await session({ password: PASSWORD, code })).status).toBe(400);

  const [recovery = ''] = recoveryCodes;
  expect(recoveryCodes).toHaveLength(8);
  expect((await session({ password: PASSWORD, code: recovery.toLowerCase() })).status).toBe(200);
  expect((await session({ password: PASSWORD, code: recovery })).status).toBe(400);
  expect((await server.access.security()).recoveryCodesLeft).toBe(7);

  expect((await asOwner(Cookie, '/security/two-factor/off', { password: 'wrong' })).status).toBe(
    400,
  );
  expect((await asOwner(Cookie, '/security/two-factor/off', { password: PASSWORD })).status).toBe(
    200,
  );
  expect((await session({ password: PASSWORD })).headers.get('Set-Cookie')).toBeTruthy();
});

test('blocks codes after five wrong ones, even right ones, and longer each time', async () => {
  const { secret } = await turnOnTwoFactor();
  setSystemTime(new Date(Date.now() + STEP_MS));
  const tryCode = async (code: string) => (await session({ password: PASSWORD, code })).status;
  for (let i = 0; i < 5; i++) expect(await tryCode('abcdef')).toBe(400);
  expect(await tryCode(codeNow(secret))).toBe(400);
  setSystemTime(new Date(Date.now() + 31_000));
  expect(await tryCode('abcdef')).toBe(400);
  setSystemTime(new Date(Date.now() + 31_000));
  expect(await tryCode(codeNow(secret))).toBe(400);
  setSystemTime(new Date(Date.now() + 31_000));
  expect(await tryCode(codeNow(secret))).toBe(200);
});

const PUBLIC = { Host: new URL(PUBLIC_URL).host, Origin: PUBLIC_URL };
async function addPasskey(Cookie: string, passkey: FakePasskey) {
  const { body } = await asOwner(
    Cookie,
    '/security/passkeys/options',
    { password: PASSWORD },
    PUBLIC_URL,
  );
  const response = passkey.register(body.challenge);
  const content = { response, name: 'Phone' };
  return (await asOwner(Cookie, '/security/passkeys', content, PUBLIC_URL)).status;
}
async function passkeySignIn(answer: (challenge: string) => object) {
  const options = await session({}, PUBLIC, '/passkey/options');
  const { challenge } = (await options.json()) as { challenge: string };
  return session({ response: answer(challenge) }, PUBLIC, '/passkey');
}

test('signs in with a passkey, without password and code', async () => {
  const { Cookie } = await turnOnTwoFactor();
  const [phone, laptop] = [new FakePasskey(PUBLIC_URL), new FakePasskey(PUBLIC_URL)];
  expect(await addPasskey(Cookie, phone)).toBe(200);
  expect(await addPasskey(Cookie, laptop)).toBe(200);

  let used: object = {};
  const response = await passkeySignIn((challenge) => (used = phone.signIn(challenge)));
  expect(response.headers.get('Set-Cookie')).toContain('Secure');
  expect(await statusWith({ Cookie: cookieOf(response) })).toBe(200);
  // The same answer again, and an answer to a question that was never asked.
  expect((await session({ response: used }, PUBLIC, '/passkey')).status).toBe(400);
  expect((await passkeySignIn(() => phone.signIn('bWFkZS11cA'))).status).toBe(400);

  const id = phone.id.toString('base64url');
  const remove = (password: string) =>
    asOwner(Cookie, '/security/passkeys/remove', { id, password });
  expect((await remove('wrong')).status).toBe(400);
  expect((await remove(PASSWORD)).status).toBe(200);
  expect((await passkeySignIn((challenge) => phone.signIn(challenge))).status).toBe(400);
  expect((await passkeySignIn((challenge) => laptop.signIn(challenge))).status).toBe(200);
});

test('refuses passkeys of other sites, other keys and unchecked users', async () => {
  const Cookie = cookieOf(await setUp());
  const mine = new FakePasskey(PUBLIC_URL);
  expect(await addPasskey(Cookie, mine)).toBe(200);
  expect(await addPasskey(Cookie, new FakePasskey('https://evil.example'))).toBe(400);
  expect(await addPasskey(Cookie, new FakePasskey(PUBLIC_URL, false))).toBe(400);
  expect((await server.access.security()).passkeys).toHaveLength(1);

  // Signs with another key under the id of mine.
  const forged = (challenge: string) => ({
    ...new FakePasskey(PUBLIC_URL).signIn(challenge),
    id: mine.id.toString('base64url'),
    rawId: mine.id.toString('base64url'),
  });
  expect((await passkeySignIn(forged)).status).toBe(400);

  // A question for adding a passkey cannot be used to sign in.
  const { body } = await asOwner(
    Cookie,
    '/security/passkeys/options',
    { password: PASSWORD },
    PUBLIC_URL,
  );
  expect((await passkeySignIn(() => mine.signIn(body.challenge))).status).toBe(400);
  // Without HTTPS there are no passkeys.
  expect((await session({}, {}, '/passkey/options')).status).toBe(400);
});

test('only the owner changes the login, not an agent and not a stranger', async () => {
  await setUp();
  const paths: [string, string][] = [
    ['GET', ''],
    ['POST', '/two-factor'],
    ['POST', '/two-factor/confirm'],
    ['POST', '/two-factor/off'],
    ['POST', '/passkeys/options'],
    ['POST', '/passkeys'],
    ['POST', '/passkeys/remove'],
  ];
  for (const [method, path] of paths) {
    // `request` sends the token of an agent.
    const agent = await server.request(`/api/security${path}`, { method });
    const stranger = await server.anonymous(`/api/security${path}`, { method });
    expect([path, agent.status, stranger.status]).toEqual([path, 401, 401]);
  }
});
