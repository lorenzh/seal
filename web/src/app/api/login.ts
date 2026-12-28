import { HttpClient, HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import {
  type AuthenticationResponseJSON,
  browserSupportsWebAuthn,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from '@simplewebauthn/browser';
import { firstValueFrom, tap } from 'rxjs';

export type LoginState = 'loading' | 'unreachable' | 'new' | 'signed-out' | 'signed-in';
export type Security = {
  twoFactor: boolean;
  recoveryCodesLeft: number;
  passkeys: { id: string; name: string; addedAt: string }[];
  tokens: { name: string; addedAt: string }[];
};
type Session = { state: LoginState | 'code-needed'; passkeys?: boolean };

const RETRY_MS = 3_000;

/** Who uses this page, and how they sign in. */
@Injectable({ providedIn: 'root' })
export class Login {
  private readonly http = inject(HttpClient);
  readonly state = signal<LoginState>('loading');
  /** Browsers know passkeys only on HTTPS addresses. */
  readonly passkeysWork = signal(false);

  async check(): Promise<void> {
    try {
      const session = await firstValueFrom(this.http.get<Session>('/api/session'));
      this.passkeysWork.set(!!session.passkeys && browserSupportsWebAuthn());
      this.state.set(session.state as LoginState);
    } catch {
      this.state.set('unreachable');
      setTimeout(() => this.check(), RETRY_MS);
    }
  }

  /** Returns true when the password is right and a code is missing. */
  async signIn(password: string, code?: string): Promise<boolean> {
    const { state } = await this.post<Session>('/api/session', { password, ...(code && { code }) });
    if (state === 'code-needed') return true;
    startAgain();
    return false;
  }

  async setUp(setupCode: string, password: string): Promise<void> {
    await this.post('/api/session/setup', { setupCode, password });
    startAgain();
  }

  async signInWithPasskey(): Promise<void> {
    const optionsJSON = await this.post<PublicKeyCredentialRequestOptionsJSON>(
      '/api/session/passkey/options',
      {},
    );
    const response: AuthenticationResponseJSON = await startAuthentication({ optionsJSON });
    await this.post('/api/session/passkey', { response });
    startAgain();
  }

  async signOut(): Promise<void> {
    await firstValueFrom(this.http.delete('/api/session'));
    startAgain();
  }

  security(): Promise<Security> {
    return firstValueFrom(this.http.get<Security>('/api/security'));
  }

  async addPasskey(password: string, name: string): Promise<void> {
    const optionsJSON = await this.post<PublicKeyCredentialCreationOptionsJSON>(
      '/api/security/passkeys/options',
      { password },
    );
    const response = await startRegistration({ optionsJSON });
    await this.post('/api/security/passkeys', { response, name });
  }

  removePasskey(id: string, password: string): Promise<unknown> {
    return this.post('/api/security/passkeys/remove', { id, password });
  }

  prepareTwoFactor(password: string): Promise<{ secret: string; address: string }> {
    return this.post('/api/security/two-factor', { password });
  }

  async confirmTwoFactor(code: string): Promise<string[]> {
    const { recoveryCodes } = await this.post<{ recoveryCodes: string[] }>(
      '/api/security/two-factor/confirm',
      { code },
    );
    return recoveryCodes;
  }

  turnOffTwoFactor(password: string): Promise<unknown> {
    return this.post('/api/security/two-factor/off', { password });
  }

  private post<T>(url: string, content: object): Promise<T> {
    return firstValueFrom(this.http.post<T>(url, content));
  }
}

/** Loads the page again, so that nothing from before stays in it. */
function startAgain(): void {
  location.reload();
}

/** Shows the login as soon as the server no longer knows this browser. */
export const noticeSignOut: HttpInterceptorFn = (request, next) => {
  const login = inject(Login);
  return next(request).pipe(
    tap({
      error: (error) => {
        if (error instanceof HttpErrorResponse && error.status === 401) {
          login.state.set('signed-out');
        }
      },
    }),
  );
};

/** Whether the user closed the question of the browser. That is no error to show. */
export function wasCancelled(error: unknown): boolean {
  return (
    (error instanceof WebAuthnError || error instanceof DOMException) &&
    ['NotAllowedError', 'AbortError'].includes(error.name)
  );
}
