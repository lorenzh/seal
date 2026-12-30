import { requireMcpAuth } from '@better-auth/mcp';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Agents } from './auth/agents.ts';
import {
  AGENT_SCOPE,
  AUTH_PATH,
  allowsAgentSignIn,
  allowsPasskeys,
  mcpAddress,
} from './auth/auth.ts';
import type { Owner } from './auth/owner.ts';
import { type Actor, type Agent, actAs } from './core/actor.ts';
import type { Core } from './core/core.ts';
import { RequestError } from './core/request-error.ts';
import { oauthClient } from './db/schema.ts';
import { deviceAddress, type Push } from './push/push.ts';

const LARGEST_BODY = 16_384;
const NO_STORE = { 'Cache-Control': 'no-store' };
/** What agents need to sign in through a browser. Better Auth has much more, which stays closed. */
const OPEN_AUTH_ROUTES = new Set([
  `GET ${AUTH_PATH}/oauth2/authorize`,
  `POST ${AUTH_PATH}/oauth2/token`,
  `POST ${AUTH_PATH}/oauth2/revoke`,
  `GET ${AUTH_PATH}/jwks`,
]);

const password = z.string().max(1_000);
const code = z.string().max(100);
/** What the browser made. The library checks what is inside. */
const response = z.looseObject({ id: z.string() });

const proof = z.union([
  z.strictObject({ passkey: response }),
  z.strictObject({ code }),
  z.strictObject({ password }),
]);

export type Login = { core: Core; owner: Owner; agents: Agents; push: Push };

/** Who sent a request, or undefined for a stranger. */
export async function actorOf(
  { owner, agents }: Login,
  request: Request,
  origin: string,
): Promise<Actor | undefined> {
  const key = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (key) return agents.byKey(key);
  const { pathname, searchParams } = new URL(request.url);
  const link = searchParams.get('key');
  if (link) return agents.byLink(link, request.method, pathname);
  return (await owner.isSignedIn(origin, request.headers)) ? 'owner' : undefined;
}

/** Keys from before the rename start with `slicer_` and still work. */
const AGENT_KEY = /^(seal|slicer)_/;

/**
 * Lets agents through to MCP: with a key, or with a token from signing in through the browser. Others
 * get the answer that tells their program where to sign in.
 */
export async function forAgent(
  { owner, agents }: Login,
  request: Request,
  origin: string,
  answer: (request: Request) => Promise<Response>,
): Promise<Response> {
  const act = (agent: Agent) => actAs(agent, () => answer(request));
  const bearer = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  const agent = bearer && AGENT_KEY.test(bearer) ? agents.byKey(bearer) : undefined;
  if (agent) return act(agent);
  if (!allowsAgentSignIn(origin)) return signInFirst();
  return requireMcpAuth(
    owner.auth(origin),
    async (_, { azp }) => {
      const known = typeof azp === 'string' ? agents.byClient(azp) : undefined;
      if (known) return act(known);
      const metadata = `${origin}/.well-known/oauth-protected-resource/mcp`;
      return signInFirst(`Bearer error="invalid_token", resource_metadata="${metadata}"`);
    },
    { resource: mcpAddress(origin), requiredScopes: [AGENT_SCOPE] },
  )(request);
}

/** Answers everything about signing in, for people and for agents. */
export function createLogin({ core, owner, agents, push }: Login) {
  /** The only part of the API that works without being signed in. */
  const session = async (route: string, request: Request, origin: string) => {
    const { headers } = request;
    const signedIn = ({ cookies }: { cookies: string[] }) => json({ state: 'signed-in' }, cookies);
    switch (route) {
      case 'GET ': {
        const passkeys = allowsPasskeys(origin);
        if (await owner.isSignedIn(origin, headers)) {
          const { cookies } = await owner.stayIn(origin, headers);
          return json({ state: 'signed-in', passkeys }, cookies);
        }
        const state = owner.hasUser() ? 'signed-out' : (await owner.isOpen()) ? 'new' : 'closed';
        return json({ state, passkeys });
      }
      case 'POST ': {
        const input = await read(request, z.strictObject({ password, code: code.optional() }));
        const result = await owner.signIn(origin, input.password, input.code);
        return result === 'code-needed' ? json({ state: result }) : signedIn(result);
      }
      case 'POST /setup': {
        const input = await read(request, z.strictObject({ password }));
        return signedIn(await owner.setUp(origin, input.password));
      }
      case 'POST /passkey/options': {
        const { options, cookies } = await owner.optionsToUsePasskey(origin);
        return json(options, cookies);
      }
      case 'POST /passkey': {
        const input = await read(request, z.strictObject({ response }));
        return signedIn(await owner.usePasskey(origin, headers, input.response));
      }
      case 'DELETE ': {
        const { cookies } = await owner.signOut(origin, headers);
        return json({ state: 'signed-out' }, cookies);
      }
    }
  };

  /** Only for the signed-in owner. An agent cannot change the login. */
  const security = async (route: string, request: Request, origin: string) => {
    const { headers } = request;
    switch (route) {
      case 'GET ':
        return json({ ...(await owner.security(origin)), agents: agents.list() });
      case 'GET /audit':
        return json(core.audit.list(new URL(request.url).searchParams.get('before') ?? undefined));
      case 'POST /password': {
        const input = await read(request, z.strictObject({ password, newPassword: password }));
        const { cookies } = await owner.changePassword(
          origin,
          headers,
          input.password,
          input.newPassword,
        );
        return json({}, cookies);
      }
      case 'POST /two-factor': {
        const input = await read(request, z.strictObject({ password }));
        return json(await owner.prepareTwoFactor(origin, headers, input.password));
      }
      case 'POST /two-factor/confirm': {
        const input = await read(request, z.strictObject({ code }));
        const { recoveryCodes, cookies } = await owner.confirmTwoFactor(
          origin,
          headers,
          input.code,
        );
        return json({ recoveryCodes }, cookies);
      }
      case 'POST /two-factor/off': {
        const input = await read(request, z.strictObject({ password }));
        return json({}, (await owner.turnOffTwoFactor(origin, headers, input.password)).cookies);
      }
      case 'POST /passkeys/options': {
        const input = await read(request, z.strictObject({ password }));
        const { options, cookies } = await owner.optionsToAddPasskey(
          origin,
          headers,
          input.password,
        );
        return json(options, cookies);
      }
      case 'POST /passkeys': {
        const input = await read(request, z.strictObject({ response, name: z.string().max(60) }));
        await owner.addPasskey(origin, headers, input.response, input.name);
        return json({});
      }
      case 'POST /passkeys/remove': {
        const input = await read(request, z.strictObject({ password, id: z.string() }));
        await owner.removePasskey(input.id, input.password);
        return json({});
      }
      case 'POST /agents': {
        const input = await read(request, z.strictObject({ password, name: z.string() }));
        await owner.checkPassword(input.password);
        return json({ key: agents.addKey(input.name) });
      }
      case 'POST /agents/remove': {
        agents.remove((await read(request, z.strictObject({ id: z.string() }))).id);
        return json({});
      }
      case 'POST /agents/request': {
        const { query } = await read(request, z.strictObject({ query: z.string() }));
        return json(describeRequest(new URLSearchParams(query)));
      }
      case 'POST /agents/answer': {
        const input = await read(
          request,
          z.strictObject({ query: z.string(), allow: z.boolean() }),
        );
        return json({ url: await answerAgent(origin, headers, input) });
      }
    }
  };

  /** What agents ask for, and the devices that hear about them. Only for the signed-in owner. */
  const asked = async (route: string, request: Request, origin: string) => {
    const { headers } = request;
    switch (route) {
      case 'GET /prints':
        return json({ requests: core.printRequests.list(), prove: owner.waysToProve(origin) });
      case 'POST /prints/passkey': {
        const { options, cookies } = await owner.optionsToUsePasskey(origin);
        return json(options, cookies);
      }
      case 'POST /prints/confirm': {
        const input = await read(
          request,
          z.strictObject({ id: z.string(), proof, guarded: z.boolean().optional() }),
        );
        core.printRequests.requireWaiting(input.id);
        await owner.prove(origin, headers, input.proof);
        return json(await core.printRequests.confirm(input.id, input.guarded));
      }
      case 'POST /prints/refuse': {
        core.printRequests.refuse((await read(request, z.strictObject({ id: z.string() }))).id);
        return json({});
      }
      case 'GET /controls':
        return json({ requests: core.controlRequests.list(), prove: owner.waysToProve(origin) });
      case 'POST /controls/confirm': {
        const input = await read(request, z.strictObject({ id: z.string(), proof }));
        core.controlRequests.requireWaiting(input.id);
        await owner.prove(origin, headers, input.proof);
        await core.controlRequests.confirm(input.id);
        return json({});
      }
      case 'POST /controls/refuse': {
        core.controlRequests.refuse((await read(request, z.strictObject({ id: z.string() }))).id);
        return json({});
      }
      case 'GET /devices':
        return json({ publicKey: push.publicKey });
      case 'POST /devices': {
        const input = await read(
          request,
          z.strictObject({ device: deviceAddress, isNew: z.boolean() }),
        );
        // Its push service gave it up. Only a new address from the browser works again.
        if (!input.isNew && !push.knows(input.device.endpoint)) return json({ known: false });
        push.add(input.device, origin);
        if (input.isNew) {
          const hello = { title: 'Seal', body: 'Notifications work on this device' };
          const { endpoint } = input.device;
          push.send(
            { ...hello, path: '/settings/notifications', id: 'hello', seconds: 60 },
            endpoint,
          );
        }
        return json({ known: true });
      }
      case 'POST /devices/remove': {
        push.remove((await read(request, z.strictObject({ endpoint: z.string() }))).endpoint);
        return json({});
      }
    }
  };

  /** What the owner sees about an agent before letting it in. */
  const describeRequest = (query: URLSearchParams) => {
    const clientId = query.get('client_id') ?? '';
    const client = core.db
      .select()
      .from(oauthClient)
      .where(eq(oauthClient.clientId, clientId))
      .get();
    if (!client) throw new RequestError('This agent is not known. Start again from the agent');
    const returnsTo = query.get('redirect_uri') ?? '';
    if (!isSafeReturn(returnsTo)) {
      throw new RequestError('The agent wants to send you to an address that is not safe');
    }
    return {
      name: client.name ?? 'An agent',
      // The agent chose its name, but these two are what they say.
      site: hostOf(clientId),
      returnsTo: hostOf(returnsTo),
    };
  };

  /** Returns the address to go back to. Better Auth checks its signature on the request. */
  const answerAgent = async (
    origin: string,
    headers: Headers,
    { query, allow }: { query: string; allow: boolean },
  ) => {
    if (!allowsAgentSignIn(origin)) throw new RequestError('Agents sign in on the HTTPS address');
    const { name } = describeRequest(new URLSearchParams(query));
    const answer = await owner
      .auth(origin)
      .api.oauth2Consent({
        body: { accept: allow, oauth_query: query },
        headers: new Headers({ Cookie: headers.get('Cookie') ?? '' }),
      })
      .catch(() => {
        throw new RequestError('This took too long. Start again from the agent');
      });
    const clientId = new URLSearchParams(query).get('client_id') ?? '';
    if (allow) agents.connect(clientId, name);
    return answer.url;
  };

  /** Returns undefined for requests that are not about signing in. */
  return async (request: Request, origin: string): Promise<Response | undefined> => {
    const { pathname } = new URL(request.url);
    if (isForAuth(request.method, pathname)) {
      if (!allowsAgentSignIn(origin)) return json({ error: 'Not found' }, [], 404);
      const body = request.method === 'POST' ? await readText(request) : undefined;
      const { method, headers } = request;
      return owner.auth(origin).handler(
        new Request(`${origin}${pathname}${new URL(request.url).search}`, {
          method,
          headers,
          body,
        }),
      );
    }
    const [, area, rest = ''] = /^\/api\/(session|security)(\/.*)?$/.exec(pathname) ?? [];
    if (!area) return undefined;
    const route = `${request.method} ${rest}`;
    if (area === 'session') {
      return (await session(route, request, origin)) ?? json({ error: 'Not found' }, [], 404);
    }
    if (!(await owner.isSignedIn(origin, request.headers))) return signInFirst();
    return (
      (await actAs(
        'owner',
        async () =>
          (await security(route, request, origin)) ?? (await asked(route, request, origin)),
      )) ?? json({ error: 'Not found' }, [], 404)
    );
  };
}

function isForAuth(method: string, pathname: string): boolean {
  return pathname.startsWith('/.well-known/')
    ? ['GET', 'HEAD'].includes(method)
    : OPEN_AUTH_ROUTES.has(`${method} ${pathname}`);
}

export function signInFirst(challenge = 'Bearer'): Response {
  return Response.json(
    { error: 'Sign in first' },
    { status: 401, headers: { ...NO_STORE, 'WWW-Authenticate': challenge } },
  );
}

/** The browser opens this address on our page, so `javascript:` and the like would run as the owner. */
function isSafeReturn(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname } = new URL(address);
  const thisDevice = ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  return protocol === 'https:' || (protocol === 'http:' && thisDevice);
}

function hostOf(address: string): string | undefined {
  return URL.canParse(address) ? new URL(address).host || undefined : undefined;
}

function json(content: unknown, cookies: string[] = [], status = 200): Response {
  const headers = new Headers(NO_STORE);
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return Response.json(content, { status, headers });
}

/** Strangers can send this, so it never reads more than a login needs. */
async function read<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) {
    throw new RequestError('Send JSON');
  }
  const parsed = schema.safeParse(parseJson(await readText(request)));
  if (!parsed.success) throw new RequestError('Something is missing in the request');
  return parsed.data;
}

/** Counts what arrives, because a proxy may leave out the length. */
async function readText(request: Request): Promise<string> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of request.body ?? []) {
    length += chunk.length;
    if (length > LARGEST_BODY) throw new RequestError('This is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
