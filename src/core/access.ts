import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod } from 'node:fs/promises';
import { z } from 'zod';
import { writeJson } from './json-file.ts';
import { RequestError } from './request-error.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A browser that was away longer than this signs in again. */
export const SESSION_DAYS = 30;
const SHORTEST_PASSWORD = 12;
const LINK_MS = 60 * 60 * 1000;
const WAITING_ATTEMPTS = 5;

const stored = z.object({
  passwordHash: z.string().optional(),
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
 * Who may use the server: one owner with a password, and agents with a token of their own. Secrets are
 * stored as hashes. The file is read every time, so that `access-cli.ts` can change it meanwhile.
 */
export class Access {
  /** Proves that whoever chooses the first password can read the log of the server. */
  readonly setupCode = randomBytes(16).toString('hex');
  private readonly linkSecret = randomBytes(32);
  private lastChange: Promise<unknown> = Promise.resolve();
  private lastAttempt: Promise<unknown> = Promise.resolve();
  private attempts = 0;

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

  /** Checks the password and returns a new session. */
  signIn(password: string): Promise<string> {
    return this.attempt(async () => {
      const { passwordHash } = await this.read();
      if (!passwordHash || !(await Bun.password.verify(password, passwordHash))) return undefined;
      return this.change((access) => {
        // The password may have been reset while this one was checked.
        if (access.passwordHash !== passwordHash) throw new RequestError('Try again');
        return newSession(access);
      });
    }, 'The password is wrong');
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

  async tokens(): Promise<{ name: string; addedAt: string }[]> {
    return (await this.read()).tokens.map(({ name, addedAt }) => ({ name, addedAt }));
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

  /** Forgets the password and signs out every browser. Tokens of agents stay. */
  reset(): Promise<void> {
    return this.change((access) => {
      access.passwordHash = undefined;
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
  private async attempt(check: () => Promise<string | undefined>, wrong: string): Promise<string> {
    if (this.attempts >= WAITING_ATTEMPTS) throw new BusyError('Too many attempts. Wait a moment');
    this.attempts++;
    const result = this.lastAttempt.then(async () => {
      const session = await check();
      if (session) return session;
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
