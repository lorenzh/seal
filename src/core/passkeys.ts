import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { Access } from './access.ts';
import { RequestError } from './request-error.ts';

const CHALLENGE_MS = 5 * 60 * 1000;
const OPEN_CHALLENGES = 200;

type Purpose = 'add' | 'sign-in';

/**
 * Passkeys of the owner. The device checks a fingerprint, face or PIN each time, so a passkey counts as
 * two factors and needs no password. Browsers bind each one to the host name it was made on.
 */
export class Passkeys {
  private readonly challenges = new Map<string, { purpose: Purpose; until: number }>();

  constructor(private readonly access: Access) {}

  /** Browsers offer passkeys only on HTTPS addresses, and on localhost. */
  static workOn(origin: string): boolean {
    const { protocol, hostname } = new URL(origin);
    return protocol === 'https:' || hostname === 'localhost';
  }

  async optionsToAdd(origin: string, password: string) {
    needSupport(origin);
    await this.access.checkPassword(password);
    const { passkeys } = await this.access.security();
    const options = await generateRegistrationOptions({
      rpName: 'slicer',
      rpID: new URL(origin).hostname,
      userName: 'slicer',
      // One owner, so always the same id: a device then replaces its passkey instead of adding one.
      userID: new TextEncoder().encode('owner'),
      attestationType: 'none',
      excludeCredentials: passkeys.map(({ id }) => ({ id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    this.remember(options.challenge, 'add');
    return options;
  }

  async add(origin: string, response: RegistrationResponseJSON, name: string): Promise<void> {
    const { registrationInfo } = await verified(() =>
      verifyRegistrationResponse({
        response,
        expectedChallenge: (challenge) => this.use(challenge, 'add'),
        expectedOrigin: origin,
        expectedRPID: new URL(origin).hostname,
      }),
    );
    if (!registrationInfo) throw refused();
    const { id, publicKey, counter } = registrationInfo.credential;
    await this.access.addPasskey({
      id,
      name: name.trim() || 'Passkey',
      publicKey: Buffer.from(publicKey).toString('base64url'),
      counter,
      addedAt: new Date().toISOString(),
    });
  }

  async optionsToSignIn(origin: string) {
    needSupport(origin);
    const options = await generateAuthenticationOptions({
      rpID: new URL(origin).hostname,
      userVerification: 'required',
    });
    this.remember(options.challenge, 'sign-in');
    return options;
  }

  /** Returns a new session. */
  async signIn(origin: string, response: AuthenticationResponseJSON): Promise<string> {
    const passkey = await this.access.passkey(response.id);
    if (!passkey) throw new RequestError('This passkey was removed. Use your password');
    const { authenticationInfo } = await verified(() =>
      verifyAuthenticationResponse({
        response,
        expectedChallenge: (challenge) => this.use(challenge, 'sign-in'),
        expectedOrigin: origin,
        expectedRPID: new URL(origin).hostname,
        credential: {
          id: passkey.id,
          publicKey: new Uint8Array(Buffer.from(passkey.publicKey, 'base64url')),
          counter: passkey.counter,
        },
      }),
    );
    return this.access.signInWithPasskey(passkey.id, authenticationInfo.newCounter);
  }

  private remember(challenge: string, purpose: Purpose): void {
    // Strangers can ask for challenges too, so only the newest ones are kept.
    const [oldest] = this.challenges.keys();
    if (oldest && this.challenges.size >= OPEN_CHALLENGES) this.challenges.delete(oldest);
    this.challenges.set(challenge, { purpose, until: Date.now() + CHALLENGE_MS });
  }

  /** Every challenge works once. */
  private use(challenge: string, purpose: Purpose): boolean {
    const open = this.challenges.get(challenge);
    this.challenges.delete(challenge);
    return open?.purpose === purpose && open.until > Date.now();
  }
}

function needSupport(origin: string): void {
  if (!Passkeys.workOn(origin)) throw new RequestError('Passkeys need the HTTPS address');
}

async function verified<T extends { verified: boolean }>(verify: () => Promise<T>): Promise<T> {
  // The library throws for most of what can be wrong. The details help nobody but an attacker.
  const result = await verify().catch(() => undefined);
  if (!result?.verified) throw refused();
  return result;
}

function refused(): RequestError {
  return new RequestError('The passkey could not be checked. Try again');
}
