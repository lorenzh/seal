import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mcpAddress } from '../src/auth/auth.ts';
import { oauthClient, oauthClientResource } from '../src/db/schema.ts';
import { Browser } from './browser.ts';
import { connect, PUBLIC_URL } from './client.ts';

const PASSWORD = 'correct horse battery';
const CLIENT = 'https://agent.example/client.json';
const CALLBACK = 'https://agent.example/callback';

let dir: string;
let server: Awaited<ReturnType<typeof connect>>;
let owner: Browser;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'agent-test-'));
  const profile = { kind: 'filament', name: 'PLA', formerNames: [], compatiblePrinters: [] };
  const index = { profiles: [profile], settings: { machine: [], process: [], filament: [] } };
  await Bun.write(join(dir, 'orca/system-profiles.json'), JSON.stringify(index));
  server = await connect(join(dir, 'orca'), join(dir, 'data'));
  owner = new Browser(server.anonymous, PUBLIC_URL);
  const { setupCode } = server.owner;
  await owner.json('POST', '/api/session/setup', { setupCode, password: PASSWORD });
  await addClient();
});
afterEach(async () => {
  setSystemTime();
  await rm(dir, { recursive: true, force: true });
});

/** What Better Auth stores after it read the document that an agent has about itself. */
async function addClient() {
  await server.owner.auth(PUBLIC_URL).$context;
  const { db } = server.core;
  db.insert(oauthClient)
    .values({
      id: 'client',
      clientId: CLIENT,
      name: 'Claude',
      redirectUris: [CALLBACK],
      tokenEndpointAuthMethod: 'none',
      grantTypes: ['authorization_code', 'refresh_token'],
      responseTypes: ['code'],
      requirePKCE: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .run();
  db.insert(oauthClientResource)
    .values({ id: 'link', clientId: CLIENT, resourceId: mcpAddress(PUBLIC_URL) })
    .run();
}

const verifier = randomBytes(32).toString('base64url');
const authorizePath = (changes: Record<string, string> = {}) =>
  `/api/auth/oauth2/authorize?${new URLSearchParams({
    client_id: CLIENT,
    redirect_uri: CALLBACK,
    response_type: 'code',
    scope: 'slicer offline_access',
    state: 'state-1',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    resource: mcpAddress(PUBLIC_URL),
    ...changes,
  })}`;
const locationOf = (response: Response) =>
  new URL(response.headers.get('Location') ?? '', PUBLIC_URL);
/** Opens the page that asks the owner and returns its question. */
async function ask(browser = owner, changes = {}) {
  const page = locationOf(await browser.fetch('GET', authorizePath(changes)));
  expect(page.pathname).toBe('/connect');
  return page.search.slice(1);
}
const answer = (query: string, allow = true, mayPrint = false) =>
  owner.json('POST', '/api/security/agents/answer', { query, allow, mayPrint });
async function tokens(fields: Record<string, string>) {
  const response = await server.anonymous('/api/auth/oauth2/token', {
    method: 'POST',
    headers: {
      Host: new URL(PUBLIC_URL).host,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ client_id: CLIENT, resource: mcpAddress(PUBLIC_URL), ...fields }),
  });
  return { status: response.status, body: JSON.parse(await response.text()) };
}
const redeem = (code: string, changes = {}) =>
  tokens({
    grant_type: 'authorization_code',
    code,
    redirect_uri: CALLBACK,
    code_verifier: verifier,
    ...changes,
  });
async function signInAgent(mayPrint = false) {
  const { body } = await answer(await ask(), true, mayPrint);
  const { body: issued } = await redeem(new URL(body.url).searchParams.get('code') ?? '');
  return issued as { access_token: string; refresh_token: string };
}
const callTool = (token: string, name: string, args = {}, host = new URL(PUBLIC_URL).host) =>
  server.anonymous('/mcp', {
    method: 'POST',
    headers: {
      Host: host,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
const agentId = () => server.agents.list().find(({ name }) => name === 'Claude')?.id ?? '';

test('tells agents where to sign in', async () => {
  const stranger = new Browser(server.anonymous, PUBLIC_URL);
  const refused = await stranger.fetch('POST', '/mcp', {});
  expect(refused.status).toBe(401);
  const metadata = /resource_metadata="([^"]+)"/.exec(
    refused.headers.get('WWW-Authenticate') ?? '',
  )?.[1];
  const resource = (await stranger.json('GET', new URL(metadata ?? '').pathname)).body;
  expect(resource.resource).toBe(`${PUBLIC_URL}/mcp`);
  const [issuer = ''] = resource.authorization_servers;
  const about = await stranger.json(
    'GET',
    `/.well-known/oauth-authorization-server${new URL(issuer).pathname}`,
  );
  expect(about.body).toMatchObject({
    issuer,
    authorization_endpoint: `${PUBLIC_URL}/api/auth/oauth2/authorize`,
    token_endpoint: `${PUBLIC_URL}/api/auth/oauth2/token`,
    code_challenge_methods_supported: ['S256'],
    client_id_metadata_document_supported: true,
  });
  expect(about.body.token_endpoint_auth_methods_supported).toContain('none');
  expect(about.body.registration_endpoint).toBeUndefined();
  // Without HTTPS there is no sign-in for agents, they use a key.
  const home = await server.anonymous('/.well-known/oauth-protected-resource/mcp');
  expect(home.status).toBe(404);
  expect((await server.anonymous(authorizePath())).status).toBe(404);
});

test('lets an agent in after the owner agreed, and keeps it when the browser signs out', async () => {
  const query = await ask();
  const { body: question } = await owner.json('POST', '/api/security/agents/request', { query });
  expect(question).toEqual({
    name: 'Claude',
    site: 'agent.example',
    returnsTo: 'agent.example',
  });
  const issued = await signInAgent();
  const listed = await callTool(issued.access_token, 'list_spools');
  expect(listed.status).toBe(200);
  expect(await listed.text()).toContain('"content"');
  // The token is for MCP only.
  const api = await server.anonymous('/api/spools', {
    headers: { Host: 'slicer.example', Authorization: `Bearer ${issued.access_token}` },
  });
  expect(api.status).toBe(401);

  await owner.fetch('DELETE', '/api/session');
  setSystemTime(new Date(Date.now() + 2 * 60 * 60 * 1000));
  expect((await callTool(issued.access_token, 'list_spools')).status).toBe(401);
  const { status, body } = await tokens({
    grant_type: 'refresh_token',
    refresh_token: issued.refresh_token,
  });
  expect(status).toBe(200);
  expect((await callTool(body.access_token, 'list_spools')).status).toBe(200);
});

test('asks a stranger to sign in, and never lets one answer', async () => {
  const stranger = new Browser(server.anonymous, PUBLIC_URL);
  const query = await ask(stranger);
  const content = { query, allow: true, mayPrint: true };
  const answered = await stranger.json('POST', '/api/security/agents/answer', content);
  expect(answered.status).toBe(401);
  // The owner may answer the same question after signing in.
  expect(new URL((await answer(query)).body.url).searchParams.get('code')).toBeTruthy();
});

test('sends a refusal back and lets nobody in', async () => {
  const { url } = (await answer(await ask(), false)).body;
  expect(new URL(url).searchParams.get('error')).toBe('access_denied');
  expect(server.agents.list().map(({ name }) => name)).toEqual(['Tester']);
});

test('refuses changed questions and other places to go back to', async () => {
  const query = await ask();
  for (const [name, value] of [
    ['redirect_uri', 'https://evil.example/callback'],
    ['client_id', 'https://evil.example/client.json'],
    ['sig', 'AAAA'],
  ] as const) {
    const changed = new URLSearchParams(query);
    changed.set(name, value);
    expect([name, (await answer(changed.toString())).status]).toEqual([name, 400]);
  }
  expect(server.agents.list()).toHaveLength(1);

  const elsewhere = { redirect_uri: 'https://evil.example/callback' };
  const to = locationOf(await owner.fetch('GET', authorizePath(elsewhere)));
  expect([to.host, to.searchParams.get('error')]).toEqual(['slicer.example', 'invalid_redirect']);
  // A question is good for ten minutes.
  setSystemTime(new Date(Date.now() + 11 * 60 * 1000));
  expect((await answer(query)).status).toBe(400);
});

test('never sends the owner to an address that runs code or is not encrypted', async () => {
  for (const redirect_uri of [
    'javascript:alert(1)//',
    'data:text/html,x',
    'http://evil.example/',
  ]) {
    const query = new URLSearchParams({ client_id: CLIENT, redirect_uri }).toString();
    for (const [path, body] of [
      ['request', { query }],
      ['answer', { query, allow: true, mayPrint: true }],
    ] as const) {
      const response = await owner.fetch('POST', `/api/security/agents/${path}`, body);
      expect(response.status).toBe(400);
      expect(await response.text()).toContain('not safe');
    }
  }
  expect(server.agents.list().some((agent) => agent.name === 'Claude')).toBe(false);
});

test('gives a token once per code, and only to the agent that asked', async () => {
  const codeOf = async () =>
    new URL((await answer(await ask(owner, { prompt: 'consent' }))).body.url).searchParams.get(
      'code',
    ) ?? '';
  expect((await redeem(await codeOf(), { code_verifier: 'x'.repeat(43) })).status).not.toBe(200);
  const code = await codeOf();
  expect((await redeem(code)).status).toBe(200);
  expect((await redeem(code)).status).not.toBe(200);
  // Without PKCE there is no code at all.
  const bare = authorizePath().replace(/&code_challenge[^&]*/g, '');
  expect(locationOf(await owner.fetch('GET', bare)).searchParams.get('error')).toBeTruthy();
});

test('an agent that signed in asks for prints only with that right, and a change works at once', async () => {
  const { access_token: token } = await signInAgent();
  const print = async () =>
    (await callTool(token, 'start_print', { jobId: 'x', printer: 'KE', spoolId: 'y' })).text();
  expect(await print()).toContain('may not ask for prints');
  const change = (mayPrint: boolean) =>
    owner.json('POST', '/api/security/agents/change', { id: agentId(), mayPrint });
  expect((await change(true)).status).toBe(200);
  expect(await print()).not.toContain('may not ask for prints');
  await change(false);
  expect(await print()).toContain('may not ask for prints');
});

test('taking access back works at once and for good', async () => {
  const issued = await signInAgent();
  expect((await callTool(issued.access_token, 'list_spools')).status).toBe(200);
  await owner.json('POST', '/api/security/agents/remove', { id: agentId() });
  const refused = await callTool(issued.access_token, 'list_spools');
  expect(refused.status).toBe(401);
  expect(refused.headers.get('WWW-Authenticate')).toContain('resource_metadata=');
  const refreshed = await tokens({
    grant_type: 'refresh_token',
    refresh_token: issued.refresh_token,
  });
  expect(refreshed.status).toBe(400);
  // Coming back needs a new yes.
  await ask();
});

test('believes no token that it did not make for MCP', async () => {
  const { access_token: token } = await signInAgent();
  const [header = '', payload = '', signature = ''] = token.split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const forged = [
    `${header}.${encode({ ...claims, exp: claims.exp + 9_999 })}.${signature}`,
    `${encode({ alg: 'none', typ: 'at+jwt' })}.${payload}.`,
    'abc',
  ];
  for (const wrong of forged) expect((await callTool(wrong, 'list_spools')).status).toBe(401);
  // The other address has no tokens of its own.
  expect((await callTool(token, 'list_spools', {}, 'slicer.test:8765')).status).toBe(401);
});

test('notes what an agent did under its name', async () => {
  const { access_token: token } = await signInAgent();
  const spool = { name: 'White', filamentProfile: 'PLA', remainingGrams: 100 };
  expect((await callTool(token, 'save_spool', spool)).status).toBe(200);
  const { entries } = server.core.audit.list();
  expect(entries.slice(0, 2).map((e) => [e.agent, e.action, e.subject])).toEqual([
    ['Claude', 'spool-added', 'White'],
    [null, 'agent-added', 'Claude may not ask for prints'],
  ]);
});
