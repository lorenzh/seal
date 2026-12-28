import { z } from 'zod';
import { type Access, SESSION_DAYS } from './core/access.ts';
import { Passkeys } from './core/passkeys.ts';
import { RequestError } from './core/request-error.ts';

const COOKIE = 'slicer_session';
const LARGEST_BODY = 16_384;
const NO_STORE = { 'Cache-Control': 'no-store' };

const password = z.string().max(1_000);
const code = z.string().max(100);
/** What the browser made. The library checks what is inside. */
const response = z.looseObject({ id: z.string() });

/** Whether this request comes from the signed-in owner, from an agent with a token, or uses a link. */
export async function isAllowed(access: Access, request: Request): Promise<boolean> {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (token) return access.knowsToken(token);
  const { pathname, searchParams } = new URL(request.url);
  const key = searchParams.get('key');
  if (key) return access.allowsLink(key, request.method, pathname);
  const session = sessionOf(request);
  return session !== undefined && access.knowsSession(session);
}

/** Answers `/api/session` and `/api/security`: signing in, and how the owner signs in. */
export function createLogin(access: Access) {
  const passkeys = new Passkeys(access);
  const signedIn = (session: string, origin: string) =>
    answer('signed-in', cookie(session, SESSION_DAYS * 24 * 60 * 60, origin));

  /** The only part of the API that works without being signed in. */
  const session = async (route: string, request: Request, origin: string) => {
    switch (route) {
      case 'GET ': {
        const state = (await isAllowed(access, request))
          ? 'signed-in'
          : (await access.hasPassword())
            ? 'signed-out'
            : 'new';
        return json({ state, passkeys: Passkeys.workOn(origin) });
      }
      case 'POST ': {
        const input = await read(request, z.strictObject({ password, code: code.optional() }));
        const result = await access.signIn(input.password, input.code);
        return result === 'code-needed'
          ? json({ state: 'code-needed' })
          : signedIn(result.session, origin);
      }
      case 'POST /setup': {
        const input = await read(request, z.strictObject({ password, setupCode: code }));
        return signedIn(await access.setUp(input.setupCode, input.password), origin);
      }
      case 'POST /passkey/options':
        return json(await passkeys.optionsToSignIn(origin));
      case 'POST /passkey': {
        const input = await read(request, z.strictObject({ response }));
        return signedIn(await passkeys.signIn(origin, input.response as never), origin);
      }
      case 'DELETE ': {
        const current = sessionOf(request);
        if (current) await access.signOut(current);
        return answer('signed-out', cookie('', 0, origin));
      }
    }
  };

  /** Only for the signed-in owner. A token of an agent cannot change the login. */
  const security = async (route: string, request: Request, origin: string) => {
    const current = sessionOf(request);
    if (!current || !(await access.knowsSession(current))) return signInFirst();
    switch (route) {
      case 'GET ':
        return json(await access.security());
      case 'POST /two-factor': {
        const input = await read(request, z.strictObject({ password }));
        return json(await access.prepareTwoFactor(input.password, new URL(origin).hostname));
      }
      case 'POST /two-factor/confirm': {
        const input = await read(request, z.strictObject({ code }));
        return json({ recoveryCodes: await access.confirmTwoFactor(input.code) });
      }
      case 'POST /two-factor/off':
        await access.turnOffTwoFactor((await read(request, z.strictObject({ password }))).password);
        return json({});
      case 'POST /passkeys/options': {
        const input = await read(request, z.strictObject({ password }));
        return json(await passkeys.optionsToAdd(origin, input.password));
      }
      case 'POST /passkeys': {
        const input = await read(request, z.strictObject({ response, name: z.string().max(60) }));
        await passkeys.add(origin, input.response as never, input.name);
        return json({});
      }
      case 'POST /passkeys/remove': {
        const input = await read(request, z.strictObject({ password, id: z.string() }));
        await access.removePasskey(input.id, input.password);
        return json({});
      }
    }
  };

  return async (request: Request, origin: string): Promise<Response | undefined> => {
    const [, area, rest = ''] =
      /^\/api\/(session|security)(\/.*)?$/.exec(new URL(request.url).pathname) ?? [];
    if (!area) return undefined;
    const handle = area === 'session' ? session : security;
    return (
      (await handle(`${request.method} ${rest}`, request, origin)) ??
      json({ error: 'Not found' }, 404)
    );
  };
}

export function signInFirst(): Response {
  return Response.json(
    { error: 'Sign in first' },
    { status: 401, headers: { ...NO_STORE, 'WWW-Authenticate': 'Bearer' } },
  );
}

function json(content: object, status = 200): Response {
  return Response.json(content, { status, headers: NO_STORE });
}

function answer(state: string, setCookie: string): Response {
  return Response.json({ state }, { headers: { ...NO_STORE, 'Set-Cookie': setCookie } });
}

function cookie(value: string, maxAge: number, origin: string): string {
  const secure = origin.startsWith('https:');
  const parts = [`${COOKIE}=${value}`, 'Path=/', `Max-Age=${maxAge}`, 'HttpOnly', 'SameSite=Lax'];
  return [...parts, ...(secure ? ['Secure'] : [])].join('; ');
}

function sessionOf(request: Request): string | undefined {
  const cookies = request.headers.get('Cookie') ?? '';
  return new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(cookies)?.[1];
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
