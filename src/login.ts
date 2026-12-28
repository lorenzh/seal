import { z } from 'zod';
import { type Access, SESSION_DAYS } from './core/access.ts';
import { RequestError } from './core/request-error.ts';

const COOKIE = 'slicer_session';
const LARGEST_BODY = 4_096;
const NO_STORE = { 'Cache-Control': 'no-store' };

const credentials = z.strictObject({
  password: z.string().max(1_000),
  setupCode: z.string().max(100).optional(),
});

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

/** Answers `/api/session`, the only part of the API that works without being signed in. */
export async function answerSession(
  access: Access,
  request: Request,
  secure: boolean,
): Promise<Response> {
  if (request.method === 'GET') {
    const state = (await isAllowed(access, request))
      ? 'signed-in'
      : (await access.hasPassword())
        ? 'signed-out'
        : 'new';
    return Response.json({ state }, { headers: NO_STORE });
  }
  if (request.method === 'POST') {
    const { password, setupCode } = await readCredentials(request);
    const session =
      setupCode === undefined
        ? await access.signIn(password)
        : await access.setUp(setupCode, password);
    return answer('signed-in', cookie(session, SESSION_DAYS * 24 * 60 * 60, secure));
  }
  if (request.method === 'DELETE') {
    const session = sessionOf(request);
    if (session) await access.signOut(session);
    return answer('signed-out', cookie('', 0, secure));
  }
  return Response.json({ error: 'Not found' }, { status: 404 });
}

function answer(state: string, setCookie: string): Response {
  return Response.json({ state }, { headers: { ...NO_STORE, 'Set-Cookie': setCookie } });
}

function cookie(value: string, maxAge: number, secure: boolean): string {
  const parts = [`${COOKIE}=${value}`, 'Path=/', `Max-Age=${maxAge}`, 'HttpOnly', 'SameSite=Lax'];
  return [...parts, ...(secure ? ['Secure'] : [])].join('; ');
}

function sessionOf(request: Request): string | undefined {
  const cookies = request.headers.get('Cookie') ?? '';
  return new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(cookies)?.[1];
}

/** Strangers can send this, so it never reads more than a password needs. */
async function readCredentials(request: Request): Promise<z.infer<typeof credentials>> {
  const length = Number(request.headers.get('Content-Length') ?? Number.NaN);
  if (
    !request.headers.get('Content-Type')?.startsWith('application/json') ||
    !(length <= LARGEST_BODY)
  ) {
    throw new RequestError('Send a short JSON body');
  }
  const parsed = credentials.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) throw new RequestError('Send a password');
  return parsed.data;
}
