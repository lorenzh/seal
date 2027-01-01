import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLogin } from '../src/auth/open.ts';
import { agents, printers, user } from '../src/db/schema.ts';
import type { SystemProfileIndex } from '../src/orca/system-profiles.ts';
import { Browser } from './browser.ts';
import { connect, PUBLIC_URL, URL_BASE } from './client.ts';
import { FakePasskey } from './fake-passkey.ts';
import { codeNow } from './totp.ts';

const INDEX: SystemProfileIndex = {
  profiles: [],
  settings: { machine: [], process: [], filament: [] },
};
const PASSWORD = 'correct horse battery';
const DAY_MS = 24 * 60 * 60 * 1000;
const STEP_MS = 30_000;

let dir: string;
let server: Awaited<ReturnType<typeof connect>>;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'access-test-'));
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(INDEX));
  await Bun.write(join(dir, 'web/index.html'), '<title>Seal</title>');
  server = await connect(join(dir, 'orca'), join(dir, 'data'), undefined, join(dir, 'web'));
});
afterEach(async () => {
  setSystemTime();
  await rm(dir, { recursive: true, force: true });
});

const newBrowser = (origin = URL_BASE) => new Browser(server.anonymous, origin);
const later = (ms: number) => setSystemTime(new Date(Date.now() + ms));
/** The owner's browser after choosing the password. */
async function ownerAt(origin = URL_BASE) {
  const browser = newBrowser(origin);
  const answer = await browser.json('POST', '/api/session/setup', {
    password: PASSWORD,
  });
  expect(answer).toEqual({ status: 200, body: { state: 'signed-in' } });
  return browser;
}
const signIn = async (password: string, code?: string, browser = newBrowser()) => ({
  ...(await browser.json('POST', '/api/session', { password, ...(code && { code }) })),
  browser,
  signedIn: (await browser.fetch('GET', '/api/spools')).status === 200,
});
const statusWith = async (headers: Record<string, string>, path = '/api/spools') =>
  (await server.anonymous(path, { headers })).status;

test('answers nothing private without a login', async () => {
  await ownerAt();
  const id = crypto.randomUUID();
  const requests: [string, string][] = [
    ['GET', '/api/printers'],
    ['GET', '/api/printers/KE/photo'],
    ['GET', '/api/jobs'],
    ['POST', '/api/prints'],
    ['PATCH', '/api/printers/KE'],
    ['GET', '/api/printers/KE'],
    ['DELETE', '/api/printers/KE'],
    ['POST', '/api/printers'],
    ['POST', '/api/printers/test'],
    ['PUT', '/api/profiles/filament/PLA'],
    ['GET', `/api/calibrations/${id}/photos/a.jpg`],
    ['GET', '/api/unknown'],
    ['POST', '/mcp'],
    ['GET', '/mcp'],
    ['GET', '/api/files'],
    ['POST', '/api/files?name=a.stl'],
    ['GET', `/api/files/${id}/content`],
    ['DELETE', `/api/folders/${id}`],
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
});

test('does not serve private data under another spelling of a path', async () => {
  for (const path of ['/%61pi/spools', '//api/spools', '/x/../api/spools', '/API/spools']) {
    const response = await server.anonymous(path);
    const text = await response.text();
    expect([path, text.startsWith('[')]).toEqual([path, false]);
  }
});

test('keeps everything of Better Auth closed that nobody needs', async () => {
  const owner = await ownerAt(PUBLIC_URL);
  const { cookieHeader } = owner;
  const paths = [
    '/sign-up/email',
    '/sign-in/email',
    '/two-factor/disable',
    '/passkey/delete-passkey',
    '/oauth2/register',
    '/oauth2/create-client',
    '/oauth2/consent',
    '/admin/oauth2/create-client',
    '/change-password',
    '/delete-user',
    '/token',
    '/oauth2/authorize/',
    '/../auth/sign-in/email',
  ];
  for (const path of paths) {
    const stranger = await newBrowser(PUBLIC_URL).fetch('POST', `/api/auth${path}`, {});
    expect([path, stranger.status]).toEqual([path, 401]);
    const signedIn = await owner.fetch('POST', `/api/auth${path}`, {});
    expect([path, signedIn.status]).toEqual([path, 404]);
  }
  expect(owner.cookieHeader).toBe(cookieHeader);
});

test('lets someone choose the password only while there is no user', async () => {
  const browser = newBrowser();
  const state = async () => (await browser.json('GET', '/api/session')).body.state;
  const setUp = async (password: string) =>
    (await browser.json('POST', '/api/session/setup', { password })).status;
  expect(await state()).toBe('new');
  expect(await setUp('short')).toBe(400);
  expect(await state()).toBe('new');

  const owner = await ownerAt();
  expect(await state()).toBe('signed-out');
  expect((await owner.json('GET', '/api/session')).body.state).toBe('signed-in');

  expect(await setUp('another password')).toBe(400);
  expect((await signIn('another password')).signedIn).toBe(false);
});

test('two people cannot both choose the first password', async () => {
  const answers = await Promise.all(
    [PASSWORD, 'another password'].map((password) =>
      newBrowser().json('POST', '/api/session/setup', { password }),
    ),
  );
  expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
});

test.each([
  [
    'a printer',
    () => {
      const printer = {
        name: 'KE',
        host: '192.0.2.1',
        profile: 'KE',
        plate: 'Cool Plate' as const,
      };
      server.core.db.insert(printers).values(printer).run();
    },
  ],
  ['a profile', () => Bun.write(join(dir, 'data/profiles/filament/Mine.json'), '{"name":"Mine"}')],
])('nobody can register on a server with %s', async (_, prepare) => {
  await prepare();
  const browser = newBrowser();
  expect((await browser.json('GET', '/api/session')).body.state).toBe('closed');
  const { status } = await browser.json('POST', '/api/session/setup', { password: PASSWORD });
  expect(status).toBe(400);

  // Someone on the server itself can choose the password, but not a bad one.
  const { owner } = server;
  await expect(owner.choosePassword('short')).rejects.toThrow('at least 12');
  await owner.choosePassword(PASSWORD);
  expect((await signIn(PASSWORD)).signedIn).toBe(true);
  await expect(owner.choosePassword('short')).rejects.toThrow('at least 12');
  expect((await signIn(PASSWORD)).signedIn).toBe(true);
});

test('signs in and out', async () => {
  await ownerAt();
  const wrong = await signIn(`${PASSWORD}!`);
  expect([wrong.status, wrong.signedIn, wrong.browser.cookies.size]).toEqual([400, false, 0]);

  const [phone, laptop] = [await signIn(PASSWORD), await signIn(PASSWORD)];
  expect([phone.signedIn, laptop.signedIn]).toEqual([true, true]);
  const { cookieHeader } = phone.browser;
  await phone.browser.fetch('DELETE', '/api/session');
  // The old cookie is dead, not only gone from the browser.
  expect(await statusWith({ Cookie: cookieHeader })).toBe(401);
  expect((await laptop.browser.fetch('GET', '/api/spools')).status).toBe(200);

  await server.owner.choosePassword('another password');
  expect((await laptop.browser.fetch('GET', '/api/spools')).status).toBe(401);
  expect((await signIn(PASSWORD)).signedIn).toBe(false);
});

test('changes the password, and signs out every other browser', async () => {
  const { owner, secret } = await turnOnTwoFactor(PUBLIC_URL);
  later(STEP_MS);
  const other = (await signIn(PASSWORD, codeNow(secret), newBrowser(PUBLIC_URL))).browser;
  const change = async (password: string, newPassword: string) =>
    (await owner.json('POST', '/api/security/password', { password, newPassword })).status;
  expect(await change('wrong', 'another password')).toBe(400);
  expect(await change(PASSWORD, 'short')).toBe(400);
  expect((await other.fetch('GET', '/api/spools')).status).toBe(200);

  expect(await change(PASSWORD, 'another password')).toBe(200);
  expect((await owner.fetch('GET', '/api/spools')).status).toBe(200);
  expect((await other.fetch('GET', '/api/spools')).status).toBe(401);
  expect((await signIn(PASSWORD)).status).toBe(400);
  // The second factor stays.
  expect((await signIn('another password')).body).toEqual({ state: 'code-needed' });
});

test('protects the cookie, and sends it only over HTTPS on an HTTPS address', async () => {
  await ownerAt();
  const cookieAt = async (origin: string) => {
    const response = await newBrowser(origin).fetch('POST', '/api/session', { password: PASSWORD });
    return response.headers.getSetCookie().find((cookie) => cookie.includes('session_token')) ?? '';
  };
  const [home, away] = [await cookieAt(URL_BASE), await cookieAt(PUBLIC_URL)];
  for (const cookie of [home, away]) {
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
  }
  expect(home).not.toContain('Secure');
  expect(away).toStartWith('__Secure-seal.session_token=');
  expect(away).toContain('Secure;');
});

test('a login does not work from another website', async () => {
  const { cookieHeader: Cookie } = await ownerAt();
  expect(await statusWith({ Cookie, Origin: 'https://evil.example' })).toBe(403);
  const response = await newBrowser().fetch(
    'POST',
    '/api/session',
    { password: PASSWORD },
    { Origin: 'https://evil.example' },
  );
  expect(response.status).toBe(403);
});

test('does not believe a changed cookie', async () => {
  const owner = await ownerAt();
  const [name = '', value = ''] = [...owner.cookies][0] ?? [];
  expect(await statusWith({ Cookie: `${name}=${value}` })).toBe(200);
  const [token = '', signature = ''] = decodeURIComponent(value).split('.');
  for (const forged of [token, `${token}.`, `${token}x.${signature}`, `.${signature}`]) {
    expect(await statusWith({ Cookie: `${name}=${encodeURIComponent(forged)}` })).toBe(401);
  }
});

test('forgets browsers that stay away, and keeps the ones in use', async () => {
  const owner = await ownerAt();
  later(20 * DAY_MS);
  // Opening the page makes it last longer.
  const response = await owner.fetch('GET', '/api/session');
  expect(response.headers.get('Set-Cookie')).toContain('session_token');
  later(25 * DAY_MS);
  expect((await owner.fetch('GET', '/api/spools')).status).toBe(200);
  later(35 * DAY_MS);
  expect((await owner.fetch('GET', '/api/spools')).status).toBe(401);
});

test('gives each agent a key that can be taken back', async () => {
  const { agents } = server;
  const [claude, codex] = [agents.addKey('claude'), agents.addKey('codex')];
  expect(() => agents.addKey('codex')).toThrow('already');
  expect(await statusWith({ Authorization: `Bearer ${claude}` })).toBe(200);
  expect(await statusWith({ Authorization: `Bearer ${claude}x` })).toBe(401);

  agents.remove(agents.list().find(({ name }) => name === 'claude')?.id ?? '');
  expect(await statusWith({ Authorization: `Bearer ${claude}` })).toBe(401);
  expect(await statusWith({ Authorization: `Bearer ${codex}` })).toBe(200);
});

test('the owner and the keys from before the new name still get in', async () => {
  await ownerAt();
  const { db } = server.core;
  const key = `slicer_${'k'.repeat(43)}`;
  const keyHash = createHash('sha256').update(key).digest('hex');
  db.update(agents).set({ keyHash }).run();
  db.update(user).set({ name: 'slicer', email: 'owner@slicer.invalid' }).run();
  // Back to before the change of the name, and of what came after it.
  for (const table of ['printers', 'inspections']) {
    db.run(`ALTER TABLE ${table} DROP COLUMN cameras`);
  }
  for (const column of ['area', 'area_live']) {
    db.run(`ALTER TABLE printers DROP COLUMN ${column}`);
  }
  db.run('ALTER TABLE guarded_prints DROP COLUMN paused_layer');
  db.run('DROP TABLE cameras');
  db.run('DROP TABLE heated_printers');
  db.run(
    'DELETE FROM __drizzle_migrations WHERE created_at IN (SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 5)',
  );
  expect((await signIn(PASSWORD)).signedIn).toBe(false);

  server = await connect(join(dir, 'orca'), join(dir, 'data'), undefined, join(dir, 'web'));
  expect((await signIn(PASSWORD)).signedIn).toBe(true);
  expect(await statusWith({ Authorization: `Bearer ${key}` })).toBe(200);
  expect(await statusWith({ Authorization: `Bearer ${key}x` })).toBe(401);
});

test('a link from an agent opens one path for an hour', async () => {
  const { command } = await server.call('get_upload_command', { name: "it's.stl" });
  const url = /'(.+)'$/.exec(command)?.[1] ?? '';
  expect(url).toStartWith('http://seal.test:8765/api/files?name=it%27s.stl&key=');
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

  later(61 * 60 * 1000);
  expect((await upload(`${pathname}${search}`)).status).toBe(401);
});

test('the links of an agent end with its access', async () => {
  const { command } = await server.call('get_upload_command', {});
  const { pathname, search } = new URL(/'(.+)'$/.exec(command)?.[1] ?? '');
  server.agents.remove(server.agents.list()[0]?.id ?? '');
  const response = await server.anonymous(`${pathname}${search}`, { method: 'POST', body: 'x' });
  expect(response.status).toBe(401);
});

test('slows down guessing', async () => {
  const { owner } = await openLogin(server.core, join(dir, 'data'), 200);
  await owner.choosePassword(PASSWORD);
  const started = performance.now();
  const guesses = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) => owner.signIn(URL_BASE, `guess ${i}`)),
  );
  const reasons = guesses.map((guess) =>
    guess.status === 'rejected' ? guess.reason.name : 'signed in',
  );
  expect(reasons.filter((name) => name === 'RequestError')).toHaveLength(5);
  expect(reasons.filter((name) => name === 'BusyError')).toHaveLength(3);
  expect(performance.now() - started).toBeGreaterThan(1_000);
  expect(await owner.signIn(URL_BASE, PASSWORD)).toHaveProperty('cookies');
  // One entry, not five.
  const failed = server.core.audit.list().entries.filter((e) => e.action === 'sign-in-failed');
  expect(failed.map(({ times }) => times)).toEqual([5]);
});

test('stores no password, key or authenticator secret as text', async () => {
  const { secret, recoveryCodes } = await turnOnTwoFactor();
  const key = server.agents.addKey('claude');
  const secrets = [PASSWORD, key, secret, ...recoveryCodes];
  const files = (await readdir(join(dir, 'data'))).filter((name) => /seal\.db|secret/.test(name));
  expect(files).toContain('auth-secret');
  for (const name of files) {
    const file = join(dir, 'data', name);
    const text = Buffer.from(await Bun.file(file).arrayBuffer()).toString('latin1');
    for (const value of secrets) expect([name, text.includes(value)]).toEqual([name, false]);
    expect([name, (await stat(file)).mode & 0o077]).toEqual([name, 0]);
  }
});

test('reads no large login', async () => {
  expect((await signIn('x'.repeat(20_000))).status).toBe(400);
  const token = await newBrowser(PUBLIC_URL).fetch('POST', '/api/auth/oauth2/token', {
    code: 'x'.repeat(20_000),
  });
  expect(token.status).toBe(400);
});

async function turnOnTwoFactor(origin = URL_BASE) {
  // Stops the clock, so that no new code begins in the middle of a test.
  later(0);
  const owner = await ownerAt(origin);
  const prepare = (password: string) =>
    owner.json('POST', '/api/security/two-factor', { password });
  expect((await prepare('wrong')).status).toBe(400);
  const { secret, address } = (await prepare(PASSWORD)).body;
  expect(address).toContain(`secret=${secret}`);
  // Showing the secret changes nothing yet.
  expect((await signIn(PASSWORD)).signedIn).toBe(true);
  const confirm = (code: string) =>
    owner.json('POST', '/api/security/two-factor/confirm', { code });
  expect((await confirm('000000')).status).toBe(400);
  const { status, body } = await confirm(codeNow(secret));
  expect(status).toBe(200);
  return { owner, secret: secret as string, recoveryCodes: body.recoveryCodes as string[] };
}

test('asks for a code once the second factor is on, and takes each code once', async () => {
  const { owner, secret, recoveryCodes } = await turnOnTwoFactor();
  const missing = await signIn(PASSWORD);
  expect([missing.body, missing.browser.cookies.size]).toEqual([{ state: 'code-needed' }, 0]);
  // A wrong password does not tell that a code is needed.
  expect((await signIn('wrong', codeNow(secret))).status).toBe(400);
  // The code that turned it on is used up.
  expect((await signIn(PASSWORD, codeNow(secret))).signedIn).toBe(false);

  later(STEP_MS);
  const code = codeNow(secret);
  expect((await signIn(PASSWORD, code)).signedIn).toBe(true);
  expect((await signIn(PASSWORD, code)).signedIn).toBe(false);

  const [recovery = ''] = recoveryCodes;
  expect(recoveryCodes).toHaveLength(8);
  expect((await signIn(PASSWORD, recovery.toLowerCase())).signedIn).toBe(true);
  expect((await signIn(PASSWORD, recovery)).signedIn).toBe(false);
  expect((await owner.json('GET', '/api/security')).body.recoveryCodesLeft).toBe(7);

  const turnOff = async (password: string) =>
    (await owner.json('POST', '/api/security/two-factor/off', { password })).status;
  expect(await turnOff('wrong')).toBe(400);
  expect((await signIn(PASSWORD)).signedIn).toBe(false);
  expect(await turnOff(PASSWORD)).toBe(200);
  expect((await signIn(PASSWORD)).signedIn).toBe(true);
});

test('blocks codes after five wrong ones, even right ones, for a while', async () => {
  const { secret } = await turnOnTwoFactor();
  later(STEP_MS);
  for (let i = 0; i < 5; i++) expect((await signIn(PASSWORD, `00000${i}`)).status).toBe(400);
  expect((await signIn(PASSWORD, codeNow(secret))).signedIn).toBe(false);
  later(16 * 60 * 1000);
  expect((await signIn(PASSWORD, codeNow(secret))).signedIn).toBe(true);
});

async function addPasskey(owner: Browser, passkey: FakePasskey) {
  const { body } = await owner.json('POST', '/api/security/passkeys/options', {
    password: PASSWORD,
  });
  const response = passkey.register(body.challenge);
  return (await owner.json('POST', '/api/security/passkeys', { response, name: 'Phone' })).status;
}
async function passkeySignIn(answer: (challenge: string) => object) {
  const browser = newBrowser(PUBLIC_URL);
  const { body } = await browser.json('POST', '/api/session/passkey/options', {});
  const response = answer(body.challenge);
  const { status } = await browser.json('POST', '/api/session/passkey', { response });
  const signedIn = (await browser.fetch('GET', '/api/spools')).status === 200;
  return { status, signedIn, response, browser };
}

test('signs in with a passkey, without password and code', async () => {
  const { owner } = await turnOnTwoFactor(PUBLIC_URL);
  const [phone, laptop] = [new FakePasskey(PUBLIC_URL), new FakePasskey(PUBLIC_URL)];
  expect(await addPasskey(owner, phone)).toBe(200);
  expect(await addPasskey(owner, laptop)).toBe(200);

  const used = await passkeySignIn((challenge) => phone.signIn(challenge));
  expect([used.status, used.signedIn]).toEqual([200, true]);
  // The same answer again, and an answer to a question that was never asked.
  const { response } = used;
  expect((await used.browser.json('POST', '/api/session/passkey', { response })).status).toBe(400);
  expect((await passkeySignIn(() => response)).signedIn).toBe(false);
  expect((await passkeySignIn(() => phone.signIn('bWFkZS11cA'))).signedIn).toBe(false);

  const { passkeys } = (await owner.json('GET', '/api/security')).body;
  expect(passkeys).toHaveLength(2);
  const remove = async (password: string) =>
    (await owner.json('POST', '/api/security/passkeys/remove', { id: passkeys[0].id, password }))
      .status;
  expect(await remove('wrong')).toBe(400);
  expect(await remove(PASSWORD)).toBe(200);
  expect((await passkeySignIn((challenge) => phone.signIn(challenge))).signedIn).toBe(false);
  expect((await passkeySignIn((challenge) => laptop.signIn(challenge))).signedIn).toBe(true);
});

test('refuses passkeys of other sites, other keys and unchecked users', async () => {
  const owner = await ownerAt(PUBLIC_URL);
  const mine = new FakePasskey(PUBLIC_URL);
  expect(await addPasskey(owner, mine)).toBe(200);
  expect(await addPasskey(owner, new FakePasskey('https://evil.example'))).toBe(400);
  expect(await addPasskey(owner, new FakePasskey(PUBLIC_URL, false))).toBe(400);
  expect((await owner.json('GET', '/api/security')).body.passkeys).toHaveLength(1);

  // Signs with another key under the id of mine.
  const id = mine.id.toString('base64url');
  const forged = (challenge: string) => ({
    ...new FakePasskey(PUBLIC_URL).signIn(challenge),
    ...{ id, rawId: id },
  });
  expect((await passkeySignIn(forged)).signedIn).toBe(false);

  // A question for adding a passkey cannot be used to sign in.
  const { body } = await owner.json('POST', '/api/security/passkeys/options', {
    password: PASSWORD,
  });
  const response = mine.signIn(body.challenge);
  expect((await owner.json('POST', '/api/session/passkey', { response })).status).toBe(400);
  // Without HTTPS there are no passkeys.
  expect((await newBrowser().json('POST', '/api/session/passkey/options', {})).status).toBe(400);
});

test('only the owner changes the login and sees the log, not an agent and not a stranger', async () => {
  await ownerAt();
  const paths: [string, string][] = [
    ['GET', ''],
    ['GET', '/audit'],
    ['POST', '/two-factor'],
    ['POST', '/two-factor/confirm'],
    ['POST', '/two-factor/off'],
    ['POST', '/passkeys/options'],
    ['POST', '/passkeys'],
    ['POST', '/passkeys/remove'],
    ['POST', '/agents'],
    ['POST', '/agents/change'],
    ['POST', '/agents/remove'],
    ['POST', '/agents/request'],
    ['POST', '/agents/answer'],
  ];
  for (const [method, path] of paths) {
    // `request` sends the key of an agent.
    const agent = await server.request(`/api/security${path}`, { method });
    const stranger = await server.anonymous(`/api/security${path}`, { method });
    expect([path, agent.status, stranger.status]).toEqual([path, 401, 401]);
  }
});

test('remembers who did what', async () => {
  const owner = await ownerAt();
  const add = { password: PASSWORD, name: 'claude' };
  const { key } = (await owner.json('POST', '/api/security/agents', add)).body;
  expect(await statusWith({ Authorization: `Bearer ${key}` })).toBe(200);
  await signIn('wrong');
  const { entries, more } = (await owner.json('GET', '/api/security/audit')).body;
  expect(more).toBe(false);
  const lines = entries.map((e: Record<string, unknown>) => [e.agent, e.action, e.subject]);
  expect(lines.slice(0, 4)).toEqual([
    [null, 'sign-in-failed', 'The password is wrong'],
    [null, 'agent-added', 'claude'],
    [null, 'password-chosen', 'On the first visit'],
    [null, 'agent-added', 'Tester'],
  ]);
  const next = `/api/security/audit?before=${entries[1].id}`;
  expect((await owner.json('GET', next)).body.entries).toHaveLength(2);
});
