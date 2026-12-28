import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod } from 'node:fs/promises';
import { z } from 'zod';
import { writeJson } from './json-file.ts';
import { RequestError } from './request-error.ts';
import { newTotpSecret, randomBase32, totpAddress, totpStep } from './totp.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A browser that was away longer than this signs in again. */
export const SESSION_DAYS = 30;
const SHORTEST_PASSWORD = 12;
const LINK_MS = 60 * 60 * 1000;
const WAITING_ATTEMPTS = 5;
const PENDING_MS = 10 * 60 * 1000;
const RECOVERY_CODES = 8;
/** After this many wrong codes in a row, codes are refused for a while, longer each time. */
const FREE_CODE_ERRORS = 5;
const LONGEST_BLOCK_MS = 60 * 60 * 1000;

const passkey = z.object({
  id: z.string(),
  name: z.string(),
  publicKey: z.string(),
  counter: z.number(),
  addedAt: z.string(),
});
type Passkey = z.infer<typeof passkey>;

const stored = z.object({
  passwordHash: z.string().optional(),
  /** `lastStep` is the time of the last used code. */
  totp: z
    .object({ secret: z.string(), lastStep: z.number(), recoveryHashes: z.array(z.string()) })
    .optional(),
  passkeys: z.array(passkey).default([]),
  sessions: z.array(z.object({ hash: z.string(), lastUsed: z.number() })).default([]),
  tokens: z
    .array(z.object({ name: z.string(), hash: z.string(), addedAt: z.string() }))
    .default([]),
});
type Stored = z.infer<typeof stored>;

/** Too many people try passwords at once. */
export class BusyError extends Error {
  override name = 'BusyError';
}

/**
 * Who may use the server: one owner with a password or passkeys, and agents with a token of their own.
 * Secrets are stored as hashes, except the one of the authenticator app, which checking a code needs.
 * The file is read every time, so that `access-cli.ts` can change it meanwhile.
 */
export class Access {
  /** Proves that whoever chooses the first password can read the log of the server. */
  readonly setupCode = randomBytes(16).toString('hex');
  private readonly linkSecret = randomBytes(32);
  private lastChange: Promise<unknown> = Promise.resolve();
  private lastAttempt: Promise<unknown> = Promise.resolve();
  private attempts = 0;
  /** A second factor that was shown but not confirmed yet. */
  private pendingTotp: { secret: string; until: number } | undefined;
  private codeErrors = { count: 0, blockedUntil: 0 };

  constructor(
    private readonly file: string,
    private readonly wrongDelayMs = 1_000,
  ) {}

  async hasPassword(): Promise<boolean> {
    return (await this.read()).passwordHash !== undefined;
  }

  /** Chooses the first password and returns a session. Works only while there is no password. */
  setUp(code: string, password: string): Promise<string> {
    return this.attempt(async () => {
      if (await this.hasPassword()) throw new RequestError('There is a password already. Sign in');
      if (!sameText(code.trim(), this.setupCode)) return undefined;
      if (password.length < SHORTEST_PASSWORD) {
        throw new RequestError(`Use at least ${SHORTEST_PASSWORD} characters`);
      }
      const passwordHash = await Bun.password.hash(password);
      return this.change((access) => {
        if (access.passwordHash) throw new RequestError('There is a password already. Sign in');
        access.passwordHash = passwordHash;
        return newSession(access);
      });
    }, 'This is not the setup code');
  }

  /**
   * Checks the password, and the code when a second factor is on. Returns a new session, or
   * `code-needed` when the password is right and the code is missing.
   */
  signIn(password: string, code?: string): Promise<{ session: string } | 'code-needed'> {
    return this.attempt(async () => {
      const passwordHash = await this.passwordHashIf(password);
      if (!passwordHash) return undefined;
      if ((await this.read()).totp) {
        if (!code) return 'code-needed';
        await this.useCode(code);
      }
      return this.change((access) => {
        // The password may have been reset while this one was checked.
        if (access.passwordHash !== passwordHash) throw new RequestError('Try again');
        return { session: newSession(access) };
      });
    }, 'The password is wrong');
  }

  /** Changes to the login ask for the password again, so that an open browser is not enough. */
  async checkPassword(password: string): Promise<void> {
    await this.attempt(() => this.passwordHashIf(password), 'The password is wrong');
  }

  async security() {
    const { totp, passkeys, tokens } = await this.read();
    return {
      twoFactor: totp !== undefined,
      recoveryCodesLeft: totp?.recoveryHashes.length ?? 0,
      passkeys: passkeys.map(({ id, name, addedAt }) => ({ id, name, addedAt })),
      tokens: tokens.map(({ name, addedAt }) => ({ name, addedAt })),
    };
  }

  /** Makes a secret for an authenticator app. It counts only after `confirmTwoFactor`. */
  async prepareTwoFactor(password: string, account: string) {
    await this.checkPassword(password);
    if ((await this.read()).totp) throw new RequestError('Two-factor sign-in is on already');
    const secret = newTotpSecret();
    this.pendingTotp = { secret, until: Date.now() + PENDING_MS };
    return { secret, address: totpAddress(secret, account) };
  }

  /** Turns the second factor on and returns the recovery codes. They cannot be read again later. */
  async confirmTwoFactor(code: string): Promise<string[]> {
    const pending = this.pendingTotp;
    if (!pending || pending.until < Date.now()) throw new RequestError('Start again');
    const lastStep = totpStep(pending.secret, withoutSpaces(code));
    if (lastStep === undefined) {
      throw new RequestError('The code is wrong. Check the time of your phone');
    }
    const codes = Array.from({ length: RECOVERY_CODES }, () => randomBase32(10));
    await this.change((access) => {
      if (access.totp) throw new RequestError('Two-factor sign-in is on already');
      access.totp = { secret: pending.secret, lastStep, recoveryHashes: codes.map(hashOf) };
    });
    this.pendingTotp = undefined;
    return codes.map((entry) => `${entry.slice(0, 5)}-${entry.slice(5)}`);
  }

  async turnOffTwoFactor(password: string): Promise<void> {
    await this.checkPassword(password);
    await this.change((access) => {
      access.totp = undefined;
    });
  }

  async passkey(id: string): Promise<Passkey | undefined> {
    return (await this.read()).passkeys.find((entry) => entry.id === id);
  }

  addPasskey(added: Passkey): Promise<void> {
    return this.change((access) => {
      if (access.passkeys.some((entry) => entry.id === added.id)) {
        throw new RequestError('This passkey is known already');
      }
      access.passkeys.push(added);
    });
  }

  async removePasskey(id: string, password: string): Promise<void> {
    await this.checkPassword(password);
    await this.change((access) => {
      const kept = access.passkeys.filter((entry) => entry.id !== id);
      if (kept.length === access.passkeys.length)
        throw new RequestError('There is no such passkey');
      access.passkeys = kept;
    });
  }

  /** Call this only after the signature of the passkey was checked. */
  signInWithPasskey(id: string, counter: number): Promise<string> {
    return this.change((access) => {
      const used = access.passkeys.find((entry) => entry.id === id);
      if (!used) throw new RequestError('This passkey was removed. Use your password');
      used.counter = counter;
      return newSession(access);
    });
  }

  async signOut(session: string): Promise<void> {
    const hash = hashOf(session);
    await this.change((access) => {
      access.sessions = access.sessions.filter((entry) => entry.hash !== hash);
    });
  }

  async knowsSession(session: string): Promise<boolean> {
    const hash = hashOf(session);
    const now = Date.now();
    const found = (await this.read()).sessions.find((entry) => entry.hash === hash);
    if (!found || expired(found.lastUsed, now)) return false;
    if (now - found.lastUsed > DAY_MS) {
      await this.change((access) => {
        for (const entry of access.sessions) if (entry.hash === hash) entry.lastUsed = now;
      });
    }
    return true;
  }

  async knowsToken(token: string): Promise<boolean> {
    const hash = hashOf(token);
    return (await this.read()).tokens.some((entry) => entry.hash === hash);
  }

  /** Returns the token. It cannot be read again later. */
  addToken(name: string): Promise<string> {
    return this.change((access) => {
      if (!name.trim()) throw new RequestError('Give the token a name');
      if (access.tokens.some((entry) => entry.name === name)) {
        throw new RequestError(`There is a token named "${name}" already`);
      }
      const token = `slicer_${randomBytes(32).toString('base64url')}`;
      access.tokens.push({ name, hash: hashOf(token), addedAt: new Date().toISOString() });
      return token;
    });
  }

  removeToken(name: string): Promise<void> {
    return this.change((access) => {
      const kept = access.tokens.filter((entry) => entry.name !== name);
      if (kept.length === access.tokens.length) {
        throw new RequestError(`There is no token named "${name}"`);
      }
      access.tokens = kept;
    });
  }

  /** Forgets the password, second factor and passkeys, and signs out every browser. Tokens of agents stay. */
  reset(): Promise<void> {
    return this.change((access) => {
      access.passwordHash = undefined;
      access.totp = undefined;
      access.passkeys = [];
      access.sessions = [];
    });
  }

  /** A key that allows one kind of request to one path for an hour, for agents that use `curl`. */
  linkKey(method: string, path: string): string {
    const until = (Date.now() + LINK_MS).toString(36);
    return `${until}.${this.sign(method, path, until)}`;
  }

  allowsLink(key: string, method: string, path: string): boolean {
    const [until = '', signature = ''] = key.split('.');
    const time = Number.parseInt(until, 36);
    return time > Date.now() && sameText(signature, this.sign(method, path, until));
  }

  private sign(method: string, path: string, until: string): string {
    return createHmac('sha256', this.linkSecret)
      .update(`${method} ${path} ${until}`)
      .digest('base64url');
  }

  /**
   * Checks one password after the other, and waits after a wrong one. This limits guessing without a
   * lock that a stranger could use to keep the owner out for long.
   */
  private async attempt<T>(check: () => Promise<T | undefined>, wrong: string): Promise<T> {
    if (this.attempts >= WAITING_ATTEMPTS) throw new BusyError('Too many attempts. Wait a moment');
    this.attempts++;
    const result = this.lastAttempt.then(async () => {
      const found = await check();
      if (found) return found;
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

  private async passwordHashIf(password: string): Promise<string | undefined> {
    const { passwordHash } = await this.read();
    return passwordHash && (await Bun.password.verify(password, passwordHash))
      ? passwordHash
      : undefined;
  }

  /**
   * Uses up a code of the app or a recovery code. Six digits can be guessed, so wrong ones block further
   * tries. Only someone who knows the password gets this far, and passkeys still work meanwhile.
   */
  private async useCode(input: string): Promise<void> {
    const code = withoutSpaces(input);
    if (this.codeErrors.blockedUntil > Date.now()) {
      throw new RequestError('Too many wrong codes. Try again later, or use a passkey');
    }
    const right = await this.change((access) => {
      if (!access.totp) return true;
      const step = totpStep(access.totp.secret, code, access.totp.lastStep);
      if (step !== undefined) {
        access.totp.lastStep = step;
        return true;
      }
      // The codes have no 0 and no 1, so these are misread letters.
      const letters = code.replaceAll('-', '').replaceAll('0', 'O').replaceAll('1', 'I');
      const hash = hashOf(letters.toUpperCase());
      const kept = access.totp.recoveryHashes.filter((entry) => entry !== hash);
      const known = kept.length < access.totp.recoveryHashes.length;
      access.totp.recoveryHashes = kept;
      return known;
    });
    if (right) {
      this.codeErrors = { count: 0, blockedUntil: 0 };
      return;
    }
    const count = this.codeErrors.count + 1;
    const blockMs =
      count < FREE_CODE_ERRORS
        ? 0
        : Math.min(30_000 * 2 ** (count - FREE_CODE_ERRORS), LONGEST_BLOCK_MS);
    this.codeErrors = { count, blockedUntil: Date.now() + blockMs };
    throw new RequestError('The code is wrong or was used already');
  }

  private async read(): Promise<Stored> {
    const file = Bun.file(this.file);
    return stored.parse((await file.exists()) ? await file.json() : {});
  }

  private change<T>(edit: (access: Stored) => T): Promise<T> {
    const result = this.lastChange.then(async () => {
      const access = await this.read();
      const answer = edit(access);
      await writeJson(this.file, access);
      await chmod(this.file, 0o600);
      return answer;
    });
    this.lastChange = result.catch(() => undefined);
    return result;
  }
}

function newSession(access: Stored): string {
  const session = randomBytes(32).toString('base64url');
  const now = Date.now();
  access.sessions = access.sessions.filter(({ lastUsed }) => !expired(lastUsed, now));
  access.sessions.push({ hash: hashOf(session), lastUsed: now });
  return session;
}

function expired(lastUsed: number, now: number): boolean {
  return now - lastUsed > SESSION_DAYS * DAY_MS;
}

/** Enough for long random secrets. Passwords get a slow hash instead. */
function hashOf(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

function sameText(a: string, b: string): boolean {
  return timingSafeEqual(Buffer.from(hashOf(a)), Buffer.from(hashOf(b)));
}

function withoutSpaces(code: string): string {
  return code.replace(/\s/g, '');
}
