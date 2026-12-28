import { APIError } from 'better-auth/api';
import { count, eq, isNull } from 'drizzle-orm';
import type { Audit } from '../core/audit.ts';
import { RequestError } from '../core/request-error.ts';
import type { Db } from '../db/database.ts';
import { account, agents, passkey, pushDevices, user } from '../db/schema.ts';
import { type Auth, allowsPasskeys, createAuth, SHORTEST_PASSWORD } from './auth.ts';

/** Better Auth knows users by mail address. There is one user, and this never gets mail. */
const OWNER = 'owner@slicer.invalid';
const WAITING_ATTEMPTS = 5;
/** Codes are valid for the 30 seconds before and after theirs too. */
const CODE_LIFE_MS = 2 * 60 * 1000;
const MOST_WRONG_CODES = 5;
const LOCK_MS = 15 * 60 * 1000;
const TOO_MANY_CODES = 'Too many wrong codes. Try again in 15 minutes, or use a passkey';

/** Too many people try passwords at once. */
export class BusyError extends Error {
  override name = 'BusyError';
}

/** What proves that the owner is here now, and not only a browser that is signed in. */
export type Proof = { passkey: { id: string } } | { code: string } | { password: string };

/** The headers of an answer, with the cookies the browser has to keep. */
type Cookies = { cookies: string[] };

/**
 * The one person who owns this server, and how they sign in. Better Auth does the work. This allows
 * only what a single owner needs, and slows down guessing. The methods take the headers of the request,
 * which hold the cookies of the browser.
 */
export class Owner {
  private lastAttempt: Promise<unknown> = Promise.resolve();
  private attempts = 0;
  private readonly auths = new Map<string, Auth>();
  private readonly usedCodes = new Map<string, number>();
  private wrongCodes = { count: 0, until: 0 };

  constructor(
    private readonly db: Db,
    private readonly audit: Audit,
    private readonly secret: string,
    /** Whether there are profiles or printers already. */
    private readonly isInUse: () => Promise<boolean>,
    private readonly wrongDelayMs = 1_000,
  ) {}

  /** Better Auth for the address that a request came in on. */
  auth(origin: string): Auth {
    const auth = this.auths.get(origin) ?? createAuth(this.db, this.secret, origin);
    this.auths.set(origin, auth);
    return auth;
  }

  hasUser(): boolean {
    return (this.db.select({ users: count() }).from(user).get()?.users ?? 0) > 0;
  }

  /** Whether the first visitor may make the user: only on a server that nobody has used yet. */
  async isOpen(): Promise<boolean> {
    return !this.hasUser() && !(await this.isInUse());
  }

  /** Makes the user and signs in. Runs in turn, so that two people cannot both do it. */
  setUp(origin: string, password: string): Promise<Cookies> {
    return this.attempt(async () => {
      if (this.hasUser()) throw new RequestError('There is a user already. Sign in');
      if (!(await this.isOpen())) {
        throw new RequestError('This server is in use. Choose the password on the server itself');
      }
      await this.createUser(password);
      this.audit.add('password-chosen', 'On the first visit');
      const { headers } = await this.auth(origin).api.signInEmail({
        body: { email: OWNER, password },
        headers: new Headers(),
        returnHeaders: true,
      });
      return { cookies: headers.getSetCookie() };
    }, 'The password was not saved');
  }

  /**
   * For someone with access to the server itself. Makes the user, or replaces it: the second factor,
   * passkeys, open browsers, devices and agents that signed in through a browser are forgotten. Agents
   * with a key stay.
   */
  async choosePassword(password: string): Promise<void> {
    checkLength(password);
    this.db.transaction((tx) => {
      tx.delete(user).run();
      tx.delete(pushDevices).run();
      tx.delete(agents).where(isNull(agents.keyHash)).run();
    });
    await this.createUser(password);
    this.audit.add('password-chosen', 'On the server itself');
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

  /** How the owner can prove here that they are present. The password alone is not enough with codes on. */
  waysToProve(origin: string): ('passkey' | 'code' | 'password')[] {
    const hasPasskey = this.db.select().from(passkey).get() !== undefined;
    const twoFactor = this.db.select().from(user).get()?.twoFactorEnabled;
    return [
      ...(hasPasskey && allowsPasskeys(origin) ? (['passkey'] as const) : []),
      twoFactor ? 'code' : 'password',
    ];
  }

  /** Asks for more than an open browser, before something that needs the owner in person. */
  async prove(origin: string, headers: Headers, proof: Proof): Promise<void> {
    const ways = this.waysToProve(origin);
    if ('passkey' in proof) {
      const { token } = await this.checkPasskey(origin, headers, proof.passkey);
      // Better Auth signs in with it, but this browser is signed in already.
      const { internalAdapter } = await this.auth(origin).$context;
      await internalAdapter.deleteSession(token);
    } else if ('code' in proof) {
      if (!ways.includes('code')) throw new RequestError('The authenticator app is not set up');
      await this.checkCode(origin, headers, proof.code);
    } else {
      if (!ways.includes('password')) throw new RequestError('Use a code of the authenticator app');
      await this.checkPassword(proof.password);
    }
  }

  /** Signs out every other browser. Second factor, passkeys and agents stay. */
  async changePassword(
    origin: string,
    headers: Headers,
    password: string,
    newPassword: string,
  ): Promise<Cookies> {
    await this.checkPassword(password);
    checkLength(newPassword);
    const answer = await this.auth(origin).api.changePassword({
      body: { currentPassword: password, newPassword, revokeOtherSessions: true },
      headers: cookiesOf(headers),
      returnHeaders: true,
    });
    this.audit.add('password-changed', 'Other browsers were signed out');
    return { cookies: answer.headers.getSetCookie() };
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
    const { cookies, name } = await this.checkPasskey(origin, headers, response);
    this.audit.add('signed-in', `With the passkey ${name}`.trim());
    return { cookies };
  }

  private async createUser(password: string): Promise<void> {
    checkLength(password);
    // Users are the same for every address, and this one brings nothing for agents along.
    const { internalAdapter, password: passwords } =
      await this.auth('http://slicer.invalid').$context;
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
  }

  private async checkPasskey(origin: string, headers: Headers, response: { id: string }) {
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
      throw new RequestError('This passkey does not work here. Try another way');
    }
    const { token } = answer.response.session;
    return { cookies: answer.headers.getSetCookie(), name: used?.name ?? '', token };
  }

  /**
   * Checks a code in a browser that is signed in. Better Auth counts wrong codes only while signing
   * in, so this counts them itself.
   */
  private async checkCode(origin: string, headers: Headers, code: string): Promise<void> {
    await this.attempt(async () => {
      if (this.wrongCodes.until > Date.now()) throw new RequestError(TOO_MANY_CODES);
      if (await this.tryCode(origin, cookiesOf(headers), code)) {
        this.wrongCodes = { count: 0, until: 0 };
        return true;
      }
      const count = this.wrongCodes.count + 1;
      const locked = count >= MOST_WRONG_CODES;
      this.wrongCodes = { count: locked ? 0 : count, until: locked ? Date.now() + LOCK_MS : 0 };
      return undefined;
    }, 'The code is wrong or was used already');
  }

  private async recoveryCodes(origin: string): Promise<string[]> {
    const userId = this.db.select().from(user).get()?.id ?? '';
    return (await this.auth(origin).api.viewBackupCodes({ body: { userId } })).backupCodes;
  }

  /** Checks a code of the app or a recovery code for a sign-in that waits for it. */
  private async useCode(origin: string, waiting: Headers, input: string): Promise<Headers> {
    const answer = await this.tryCode(origin, new Headers({ Cookie: pairsOf(waiting) }), input);
    if (answer) return answer;
    this.audit.addFailure('Right password, wrong code');
    throw new RequestError('The code is wrong or was used already');
  }

  /** Uses up a code and returns the headers of the answer, or undefined when it does not fit. */
  private async tryCode(origin: string, headers: Headers, input: string) {
    const { api } = this.auth(origin);
    const code = withoutSpaces(input).toUpperCase();
    if (this.isUsed(code)) return undefined;
    const answer = await unlessRefused(
      /^\d{6}$/.test(code)
        ? api.verifyTOTP({ body: { code }, headers, returnHeaders: true })
        : api.verifyBackupCode({
            body: { code: recoveryCode(code) },
            headers,
            returnHeaders: true,
          }),
    );
    if (answer) this.useUp(code);
    return answer?.headers;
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

function checkLength(password: string): void {
  if (password.length < SHORTEST_PASSWORD) {
    throw new RequestError(`Use at least ${SHORTEST_PASSWORD} characters`);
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
      throw new RequestError(TOO_MANY_CODES);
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
