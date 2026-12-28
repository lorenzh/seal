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

export type LoginState =
  | 'loading'
  | 'unreachable'
  /** Nobody has used this server yet. The first visitor chooses the password. */
  | 'new'
  /** There is no user, but there is data. Only someone on the server itself can make one. */
  | 'closed'
  | 'signed-out'
  | 'signed-in';
export type Security = {
  twoFactor: boolean;
  recoveryCodesLeft: number;
  passkeys: { id: string; name: string; addedAt: string }[];
  agents: AgentAccess[];
};
export type AgentAccess = {
  id: string;
  name: string;
  /** It has a key instead of signing in through the browser. */
  hasKey: boolean;
  mayPrint: boolean;
  addedAt: string;
  lastUsedAt: string | null;
};
/** An agent that waits for the owner's yes. The hosts are missing when they are not known. */
export type AgentRequest = { name: string; site?: string; returnsTo?: string };
export type LogEntry = {
  id: string;
  at: string;
  /** Null is the owner. */
  agent: string | null;
  action: string;
  subject: string;
  times: number;
};
/** What proves that the owner is here now. */
export type Proof =
  { passkey: AuthenticationResponseJSON } | { code: string } | { password: string };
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

  async setUp(password: string): Promise<void> {
    await this.post('/api/session/setup', { password });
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

  /** Asks for a passkey although this browser is signed in already. */
  async askPasskey(): Promise<AuthenticationResponseJSON> {
    const optionsJSON = await this.post<PublicKeyCredentialRequestOptionsJSON>(
      '/api/security/prints/passkey',
      {},
    );
    return startAuthentication({ optionsJSON });
  }

  async signOut(): Promise<void> {
    await firstValueFrom(this.http.delete('/api/session'));
    startAgain();
  }

  security(): Promise<Security> {
    return firstValueFrom(this.http.get<Security>('/api/security'));
  }

  changePassword(password: string, newPassword: string): Promise<unknown> {
    return this.post('/api/security/password', { password, newPassword });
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

  async addAgentKey(password: string, name: string, mayPrint: boolean): Promise<string> {
    const content = { password, name, mayPrint };
    return (await this.post<{ key: string }>('/api/security/agents', content)).key;
  }

  changeAgent(id: string, mayPrint: boolean): Promise<unknown> {
    return this.post('/api/security/agents/change', { id, mayPrint });
  }

  removeAgent(id: string): Promise<unknown> {
    return this.post('/api/security/agents/remove', { id });
  }

  /** Reads what the agent asks for in the address of the page. */
  agentRequest(query: string): Promise<AgentRequest> {
    return this.post('/api/security/agents/request', { query });
  }

  /** Returns the address that takes the answer back to the agent. */
  async answerAgent(query: string, allow: boolean, mayPrint: boolean): Promise<string> {
    const content = { query, allow, mayPrint };
    return (await this.post<{ url: string }>('/api/security/agents/answer', content)).url;
  }

  log(before?: string): Promise<{ entries: LogEntry[]; more: boolean }> {
    return firstValueFrom(
      this.http.get<{ entries: LogEntry[]; more: boolean }>('/api/security/audit', {
        params: before ? { before } : {},
      }),
    );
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
