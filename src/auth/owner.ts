import { randomBytes } from 'node:crypto';
import { APIError } from 'better-auth/api';
import { count, eq, isNull } from 'drizzle-orm';
import type { Audit } from '../core/audit.ts';
import { RequestError } from '../core/request-error.ts';
import type { Db } from '../db/database.ts';
import { account, agents, passkey, user } from '../db/schema.ts';
import { sameText } from './agents.ts';
import { type Auth, allowsPasskeys, createAuth, SHORTEST_PASSWORD } from './auth.ts';

/** Better Auth knows users by mail address. There is one user, and this never gets mail. */
const OWNER = 'owner@slicer.invalid';
const WAITING_ATTEMPTS = 5;
/** Codes are valid for the 30 seconds before and after theirs too. */
const CODE_LIFE_MS = 2 * 60 * 1000;

/** Too many people try passwords at once. */
export class BusyError extends Error {
  override name = 'BusyError';
}

/** The headers of an answer, with the cookies the browser has to keep. */
type Cookies = { cookies: string[] };

/**
 * The one person who owns this server, and how they sign in. Better Auth does the work. This allows
 * only what a single owner needs, and slows down guessing. The methods take the headers of the request,
 * which hold the cookies of the browser.
 */
export class Owner {
  /** Proves that whoever chooses the first password can read the log of the server. */
  readonly setupCode = randomBytes(16).toString('hex');
  private lastAttempt: Promise<unknown> = Promise.resolve();
  private attempts = 0;
  private readonly auths = new Map<string, Auth>();
  private readonly usedCodes = new Map<string, number>();

  constructor(
    private readonly db: Db,
    private readonly audit: Audit,
    private readonly secret: string,
    private readonly wrongDelayMs = 1_000,
  ) {}

  /** Better Auth for the address that a request came in on. */
  auth(origin: string): Auth {
    const auth = this.auths.get(origin) ?? createAuth(this.db, this.secret, origin);
    this.auths.set(origin, auth);
    return auth;
  }

  hasPassword(): boolean {
    return (this.db.select({ users: count() }).from(user).get()?.users ?? 0) > 0;
  }

  /** Chooses the first password and signs in. Works only while there is no password. */
  setUp(origin: string, setupCode: string, password: string): Promise<Cookies> {
    return this.attempt(async () => {
      if (this.hasPassword()) throw new RequestError('There is a password already. Sign in');
      if (!sameText(setupCode.trim(), this.setupCode)) return undefined;
      if (password.length < SHORTEST_PASSWORD) {
        throw new RequestError(`Use at least ${SHORTEST_PASSWORD} characters`);
      }
      const { internalAdapter, password: passwords } = await this.auth(origin).$context;
      const hash = await passwords.hash(password);
      const created = await internalAdapter.createUser(
        { email: OWNER, name: 'slicer', emailVerified: true },
        { method: 'email-password' },
      );
      await internalAdapter.linkAccount({
        userId: created.id,
        providerId: 'credential',
        accountId: created.id,
        password: hash,
      });
      this.audit.add('password-chosen', 'With the setup code');
      const { headers } = await this.auth(origin).api.signInEmail({
        body: { email: OWNER, password },
        headers: new Headers(),
        returnHeaders: true,
      });
      return { cookies: headers.getSetCookie() };
    }, 'This is not the setup code');
  }

  /** Checks the password, and the code when a second factor is on. */
  signIn(origin: string, password: string, code?: string): Promise<Cookies | 'code-needed'> {
    const { api } = this.auth(origin);
    return this.attempt(async () => {
      const first = await unlessRefused(
        api.signInEmail({
          body: { email: OWNER, password },
          headers: new Headers(),
          returnHeaders: true,
        }),
      );
      if (!first) return undefined;
      let { headers } = first;
      const codeNeeded = 'twoFactorRedirect' in first.response;
      if (codeNeeded) {
        if (!code) return 'code-needed';
        headers = await this.useCode(origin, headers, code);
      }
      this.audit.add('signed-in', codeNeeded ? 'With password and code' : 'With the password');
      return { cookies: headers.getSetCookie() };
    }, 'The password is wrong');
  }

  async signOut(origin: string, headers: Headers): Promise<Cookies> {
    const answer = await this.auth(origin).api.signOut({
      headers: cookiesOf(headers),
      returnHeaders: true,
    });
    return { cookies: answer.headers.getSetCookie() };
  }

  /** Whether this browser is signed in. */
  async isSignedIn(origin: string, headers: Headers): Promise<boolean> {
    if (!headers.has('Cookie')) return false;
    const query = { disableRefresh: true };
    return (
      (await this.auth(origin).api.getSession({ headers: cookiesOf(headers), query })) !== null
    );
  }

  /** Keeps a browser signed in that is in use. Call it when the page is opened. */
  async stayIn(origin: string, headers: Headers): Promise<Cookies> {
    const answer = await this.auth(origin).api.getSession({
      headers: cookiesOf(headers),
      returnHeaders: true,
    });
    return { cookies: answer.headers.getSetCookie() };
  }

  /** Changes to the login ask for the password again, so that an open browser is not enough. */
  async checkPassword(password: string): Promise<void> {
    await this.attempt(async () => {
      const hash = this.db.select().from(account).get()?.password;
      return hash && (await Bun.password.verify(password, hash));
    }, 'The password is wrong');
  }

  async security(origin: string) {
    const found = this.db.select().from(user).get();
    const twoFactor = found?.twoFactorEnabled ?? false;
    const passkeys = this.db.select().from(passkey).all();
    return {
      twoFactor,
      recoveryCodesLeft: twoFactor ? (await this.recoveryCodes(origin)).length : 0,
      passkeys: passkeys.map(({ id, name, createdAt }) => ({
        ...{ id, name: name ?? 'Passkey' },
        addedAt: createdAt?.toISOString() ?? '',
      })),
    };
  }

  /** Makes a secret for an authenticator app. It counts only after `confirmTwoFactor`. */
  async prepareTwoFactor(origin: string, headers: Headers, password: string) {
    await this.checkPassword(password);
    const answer = await this.auth(origin).api.enableTwoFactor({
      body: { password },
      headers: cookiesOf(headers),
    });
    if (answer.method !== 'totp') throw new Error('Better Auth chose another second factor');
    const secret = new URL(answer.totpURI).searchParams.get('secret') ?? '';
    return { secret, address: answer.totpURI };
  }

  /** Turns the second factor on and returns the recovery codes. */
  async confirmTwoFactor(origin: string, headers: Headers, code: string) {
    const answer = await unlessRefused(
      this.auth(origin).api.verifyTOTP({
        body: { code: withoutSpaces(code) },
        headers: cookiesOf(headers),
        returnHeaders: true,
      }),
    );
    if (!answer) throw new RequestError('The code is wrong. Check the time of your phone');
    this.useUp(withoutSpaces(code));
    this.audit.add('two-factor-on', 'Authenticator app');
    return {
      cookies: answer.headers.getSetCookie(),
      recoveryCodes: await this.recoveryCodes(origin),
    };
  }

  async turnOffTwoFactor(origin: string, headers: Headers, password: string): Promise<Cookies> {
    await this.checkPassword(password);
    const answer = await this.auth(origin).api.disableTwoFactor({
      body: { password },
      headers: cookiesOf(headers),
      returnHeaders: true,
    });
    this.audit.add('two-factor-off', 'Authenticator app');
    return { cookies: answer.headers.getSetCookie() };
  }

  async optionsToAddPasskey(origin: string, headers: Headers, password: string) {
    needsPasskeys(origin);
    await this.checkPassword(password);
    const answer = await this.auth(origin).api.generatePasskeyRegistrationOptions({
      headers: cookiesOf(headers),
      returnHeaders: true,
    });
    return { options: answer.response, cookies: answer.headers.getSetCookie() };
  }

  /** The browser answers the question of `optionsToAddPasskey`, which only the owner gets. */
  async addPasskey(origin: string, headers: Headers, response: object, name: string) {
    needsPasskeys(origin);
    const named = name.trim() || 'Passkey';
    const added = await unlessRefused(
      this.auth(origin).api.verifyPasskeyRegistration({
        body: { response, name: named },
        headers: cookiesOf(headers),
      }),
    );
    if (!added) throw new RequestError('This passkey does not work here. Try again');
    this.audit.add('passkey-added', named);
  }

  async removePasskey(id: string, password: string): Promise<void> {
    await this.checkPassword(password);
    const removed = this.db.delete(passkey).where(eq(passkey.id, id)).returning().get();
    if (!removed) throw new RequestError('There is no such passkey');
    this.audit.add('passkey-removed', removed.name ?? 'Passkey');
  }

  async optionsToUsePasskey(origin: string) {
    needsPasskeys(origin);
    const answer = await this.auth(origin).api.generatePasskeyAuthenticationOptions({
      headers: new Headers(),
      returnHeaders: true,
    });
    return { options: answer.response, cookies: answer.headers.getSetCookie() };
  }

  async usePasskey(origin: string, headers: Headers, response: { id: string }): Promise<Cookies> {
    needsPasskeys(origin);
    const used = this.db.select().from(passkey).where(eq(passkey.credentialID, response.id)).get();
    const answer = await unlessRefused(
      this.auth(origin).api.verifyPasskeyAuthentication({
        body: { response: response as never },
        headers: cookiesOf(headers),
        returnHeaders: true,
      }),
    );
    if (!answer) {
      this.audit.addFailure('With a passkey');
      throw new RequestError('This passkey does not work here. Use your password');
    }
    this.audit.add('signed-in', `With the passkey ${used?.name ?? ''}`.trim());
    return { cookies: answer.headers.getSetCookie() };
  }

  /**
   * Forgets the password, second factor and passkeys, and signs out every browser. Agents that signed
   * in through one are forgotten too, the ones with a key stay.
   */
  reset(): void {
    this.db.transaction((tx) => {
      tx.delete(user).run();
      tx.delete(agents).where(isNull(agents.keyHash)).run();
    });
  }

  private async recoveryCodes(origin: string): Promise<string[]> {
    const userId = this.db.select().from(user).get()?.id ?? '';
    return (await this.auth(origin).api.viewBackupCodes({ body: { userId } })).backupCodes;
  }

  /** Checks a code of the app or a recovery code for a sign-in that waits for it. */
  private async useCode(origin: string, waiting: Headers, input: string): Promise<Headers> {
    const { api } = this.auth(origin);
    const headers = new Headers({ Cookie: pairsOf(waiting) });
    const code = withoutSpaces(input).toUpperCase();
    const isFromApp = /^\d{6}$/.test(code);
    const answer = this.isUsed(code)
      ? undefined
      : await unlessRefused(
          isFromApp
            ? api.verifyTOTP({ body: { code }, headers, returnHeaders: true })
            : api.verifyBackupCode({
                body: { code: recoveryCode(code) },
                headers,
                returnHeaders: true,
              }),
        );
    if (answer) {
      this.useUp(code);
      return answer.headers;
    }
    this.audit.addFailure('Right password, wrong code');
    throw new RequestError('The code is wrong or was used already');
  }

  /** Better Auth takes a code of the app again while its time runs. This does not. */
  private isUsed(code: string): boolean {
    return (this.usedCodes.get(code) ?? 0) > Date.now();
  }

  private useUp(code: string): void {
    const now = Date.now();
    for (const [used, until] of this.usedCodes) if (until < now) this.usedCodes.delete(used);
    this.usedCodes.set(code, now + CODE_LIFE_MS);
  }

  /**
   * Checks one password after the other, and waits after a wrong one. This limits guessing without a
   * lock that a stranger could use to keep the owner out for long.
   */
  private async attempt<T>(check: () => Promise<T | undefined>, wrong: string) {
    if (this.attempts >= WAITING_ATTEMPTS) throw new BusyError('Too many attempts. Wait a moment');
    this.attempts++;
    const result = this.lastAttempt.then(async () => {
      const found = await check();
      if (found) return found;
      this.audit.addFailure(wrong);
      await Bun.sleep(this.wrongDelayMs);
      throw new RequestError(wrong);
    });
    this.lastAttempt = result.catch(() => undefined);
    try {
      return await result;
    } finally {
      this.attempts--;
    }
  }
}

function needsPasskeys(origin: string): void {
  if (!allowsPasskeys(origin)) throw new RequestError('Passkeys need the HTTPS address of slicer');
}

/** Waits for Better Auth. Returns undefined when it says no, and passes on when it failed. */
async function unlessRefused<T>(answer: Promise<T>): Promise<T | undefined> {
  try {
    return await answer;
  } catch (error) {
    if (!(error instanceof APIError) || error.statusCode >= 500) throw error;
    if (error.statusCode === 429) {
      throw new RequestError('Too many wrong codes. Try again in 15 minutes, or use a passkey');
    }
    return undefined;
  }
}

/** Only what Better Auth needs to know about a request. `http.ts` has checked the rest. */
function cookiesOf(headers: Headers): Headers {
  return new Headers({ Cookie: headers.get('Cookie') ?? '' });
}

/** The cookies that an answer sets, as a browser would send them back. */
function pairsOf(headers: Headers): string {
  const cookies = headers.getSetCookie().map((cookie) => cookie.split(';')[0] ?? '');
  return cookies.filter((cookie) => !cookie.endsWith('=')).join('; ');
}

function withoutSpaces(code: string): string {
  return code.replace(/\s/g, '');
}

/** The codes have no 0 and no 1, so these are misread letters. */
function recoveryCode(code: string): string {
  const letters = code.replaceAll('-', '').replaceAll('0', 'O').replaceAll('1', 'I');
  return `${letters.slice(0, 5)}-${letters.slice(5)}`;
}
