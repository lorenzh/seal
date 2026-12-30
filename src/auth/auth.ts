import { randomBytes } from 'node:crypto';
import { chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { mcp } from '@better-auth/mcp';
import { passkey } from '@better-auth/passkey';
import { betterAuth } from 'better-auth';
import { jwt, twoFactor } from 'better-auth/plugins';
import type { Db } from '../db/database.ts';
import * as schema from '../db/schema.ts';

export const AUTH_PATH = '/api/auth';
/**
 * The only thing agents ask for. What each one may do is in the table `agents`, see `agents.ts`. It keeps
 * the old name of this project, because agents that are connected already ask for it again.
 */
export const AGENT_SCOPE = 'slicer';
export const SHORTEST_PASSWORD = 12;
const DAY = 24 * 60 * 60;
const RECOVERY_CODES = 8;
/** The page that signs in and then asks whether an agent may connect. */
const CONNECT_PAGE = '/connect';

export type Auth = ReturnType<typeof createAuth>;

/**
 * Better Auth for one address of the server. Each address has its own, because cookies, passkeys and
 * sign-in for agents belong to an address. They share the database, so there is one owner.
 *
 * `http.ts` passes only a few OAuth paths on to it. Everything else goes through `Owner`.
 */
export function createAuth(db: Db, secret: string, address: string) {
  const { origin, hostname } = new URL(address);
  const forAgents = [
    mcp({
      loginPage: CONNECT_PAGE,
      consentPage: CONNECT_PAGE,
      resource: mcpAddress(allowsAgentSignIn(origin) ? origin : 'http://localhost'),
      scopes: [AGENT_SCOPE, 'offline_access'],
      grantTypes: ['authorization_code', 'refresh_token'],
    }),
    // Agents name themselves with the address of a document about them, so nobody has to register.
    cimd({
      fetchClientMetadataResource,
      metadataProfile: 'mcp-2026-07-28',
      metadataFetchPolicy: { maximumFetchesPerMinute: 20 },
    }),
  ] as const;
  const plugins = [
    twoFactor({
      issuer: hostname,
      accountLockout: { maxFailedAttempts: 5, durationSeconds: 15 * 60 },
      backupCodeOptions: { customBackupCodesGenerate: newRecoveryCodes },
    }),
    // A passkey replaces password and code, so the device has to check a fingerprint, face or PIN.
    passkey({
      rpID: hostname,
      rpName: 'Seal',
      origin,
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    }),
    jwt({ disableSettingJwtHeader: true }),
    ...forAgents,
  ] as const;

  return betterAuth({
    appName: 'Seal',
    baseURL: origin,
    basePath: AUTH_PATH,
    secret,
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    onAPIError: { errorURL: `${origin}${CONNECT_PAGE}` },
    telemetry: { enabled: false },
    // `Owner` adds the only user, and it slows down guessing for all callers together. A limit per
    // caller would need their address, which only the proxy knows.
    rateLimit: { enabled: false },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: SHORTEST_PASSWORD,
      maxPasswordLength: 1_000,
      password: {
        hash: (password) => Bun.password.hash(password),
        verify: ({ hash, password }) => Bun.password.verify(password, hash),
      },
    },
    // `Owner` asks for the password before changes to the login, so sessions need no fresh sign-in.
    session: { expiresIn: 30 * DAY, updateAge: DAY, freshAge: 0 },
    advanced: { cookiePrefix: 'seal' },
    // The cast keeps the types of all endpoints. `allowsAgentSignIn` guards the missing ones.
    plugins: (allowsAgentSignIn(origin) ? [...plugins] : plugins.slice(0, 3)) as unknown as [
      ...typeof plugins,
    ],
  });
}

/** OAuth needs HTTPS, except on this computer. On other addresses agents use a key. */
export function allowsAgentSignIn(address: string): boolean {
  const { protocol, hostname } = new URL(address);
  return protocol === 'https:' || ['localhost', '127.0.0.1'].includes(hostname);
}

/** Browsers know passkeys only on HTTPS addresses with a name, and on this computer. */
export function allowsPasskeys(address: string): boolean {
  const { protocol, hostname } = new URL(address);
  return hostname === 'localhost' || (protocol === 'https:' && !/^[\d.]+$|^\[/.test(hostname));
}

export function mcpAddress(origin: string): string {
  return `${origin}/mcp`;
}

/**
 * Signs cookies and encrypts the secret of the authenticator app. It is not in the database, so a copy
 * of that alone is not enough to make codes.
 */
export async function authSecret(dataDir: string): Promise<string> {
  const file = join(dataDir, 'auth-secret');
  if (!(await Bun.file(file).exists())) {
    await Bun.write(file, randomBytes(32).toString('base64url'), { mode: 0o600 });
    await chmod(file, 0o600);
  }
  return (await Bun.file(file).text()).trim();
}

/** Capital letters and digits that nobody confuses, like `K7QXM-2PWDA`. */
function newRecoveryCodes(): string[] {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  return Array.from({ length: RECOVERY_CODES }, () => {
    const code = [...randomBytes(10)].map((byte) => letters[byte % 32]).join('');
    return `${code.slice(0, 5)}-${code.slice(5)}`;
  });
}
