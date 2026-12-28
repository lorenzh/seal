import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { renderSVG } from 'uqr';
import { Login, type Security } from '../api/login';
import { Notifications } from '../api/notifications';
import { errorText, showError } from '../api/slicer';
import { day } from '../ui/format';
import { AgentsSection } from './agents-section';
import { AppSection } from './app-section';
import { type Question, QuestionForm, valuesOf } from './question-form';

type Area = 'password' | 'passkeys' | 'two-factor';

/** How the owner signs in, and who else may use the server. */
@Component({
  selector: 'app-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AgentsSection, AppSection, HlmButton, HlmInput, HlmLabel, QuestionForm, RouterLink],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="pane-bar">
      <h1 class="pane-title">Account</h1>
      <button hlmBtn variant="outline" (click)="signOut()">Sign out</button>
    </div>
    <div class="scroll-area">
      @if (security(); as security) {
        <div class="mx-auto grid max-w-2xl grid-cols-[minmax(0,1fr)] divide-y px-4">
          <section class="grid grid-cols-[minmax(0,1fr)] gap-3 py-5" aria-labelledby="own-password">
            <h2 id="own-password" class="text-lg tracking-tight">Password</h2>
            @if (askedIn('password'); as asked) {
              <app-question-form [question]="asked.question" (closed)="close($event)" />
            } @else {
              <button hlmBtn variant="outline" class="h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9" (click)="changePassword()">
                Change password
              </button>
            }
          </section>

          <section class="grid grid-cols-[minmax(0,1fr)] gap-3 py-5" aria-labelledby="passkeys">
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1">
              <h2 id="passkeys" class="text-lg tracking-tight">Passkeys</h2>
              <p class="text-muted-foreground">
                Sign in with your fingerprint, face or PIN, without password and code.
              </p>
            </div>
            @if (security.passkeys.length) {
              <ul class="divide-y rounded-xl border">
                @for (passkey of security.passkeys; track passkey.id) {
                  <li class="flex flex-wrap items-center gap-x-3 px-3 py-2">
                    <span class="min-w-0 flex-1 basis-32 wrap-anywhere">
                      <span class="font-medium">{{ passkey.name }}</span>
                      <span class="block text-sm text-muted-foreground">
                        Added {{ day(passkey.addedAt) }}
                      </span>
                    </span>
                    <button
                      hlmBtn
                      variant="ghost"
                      [attr.aria-label]="'Remove passkey ' + passkey.name"
                      (click)="removePasskey(passkey)"
                    >
                      Remove
                    </button>
                  </li>
                }
              </ul>
            }
            @if (askedIn('passkeys'); as asked) {
              <app-question-form [question]="asked.question" (closed)="close($event)" />
            } @else if (login.passkeysWork()) {
              <button hlmBtn variant="outline" class="h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9" (click)="addPasskey()">
                Add a passkey
              </button>
            } @else {
              <p>To add one, open slicer on its HTTPS address.</p>
            }
          </section>

          <section class="grid grid-cols-[minmax(0,1fr)] gap-3 py-5" aria-labelledby="two-factor">
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1">
              <h2 id="two-factor" class="text-lg tracking-tight">Authenticator app</h2>
              <p class="text-muted-foreground">
                @if (security.twoFactor) {
                  On. Signing in with the password also needs a code.
                  {{ security.recoveryCodesLeft }} recovery codes left.
                } @else {
                  Off. When it is on, the password alone is not enough.
                }
              </p>
            </div>
            @if (recoveryCodes().length) {
              <div class="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl bg-muted p-4">
                <p>
                  Save these recovery codes now, they are not shown again. Each one works once when you
                  do not have your phone.
                </p>
                <ul class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-1 font-mono">
                  @for (code of recoveryCodes(); track code) {
                    <li>{{ code }}</li>
                  }
                </ul>
                <div class="flex flex-wrap gap-2">
                  <button hlmBtn variant="outline" (click)="saveCodes()">Save as a file</button>
                  <button hlmBtn (click)="recoveryCodes.set([])">I have saved them</button>
                </div>
              </div>
            } @else if (askedIn('two-factor'); as asked) {
              <app-question-form [question]="asked.question" (closed)="close($event)" />
            } @else if (setup(); as setup) {
              <form class="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-xl bg-muted p-4" (submit)="confirmTwoFactor($event)">
                <p>Scan this with your authenticator app, then type the code it shows.</p>
                <img
                  class="w-full max-w-52 rounded-lg"
                  alt="QR code for the authenticator app"
                  [src]="setup.picture"
                />
                <p class="text-sm">
                  On this phone?
                  <a class="inline-block py-2 text-blue underline underline-offset-4" [href]="setup.address">
                    Open the app
                  </a>
                  or type this key:
                  <span class="block font-mono wrap-anywhere">{{ setup.secret }}</span>
                </p>
                <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                  <label hlmLabel for="code">Code</label>
                  <input
                    hlmInput
                    id="code"
                    name="code"
                    class="bg-background"
                    inputmode="numeric"
                    autocomplete="one-time-code"
                    required
                  />
                </div>
                @if (problem(); as text) {
                  <p role="alert" class="text-destructive">{{ text }}</p>
                }
                <div class="flex flex-wrap gap-2">
                  <button hlmBtn type="submit" [disabled]="busy()">Turn on</button>
                  <button hlmBtn type="button" variant="ghost" (click)="setup.cancel()">Cancel</button>
                </div>
              </form>
            } @else if (security.twoFactor) {
              <button hlmBtn variant="outline" class="h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9" (click)="turnOff()">
                Turn off
              </button>
            } @else {
              <button hlmBtn variant="outline" class="h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9" (click)="turnOn()">
                Set up
              </button>
            }
          </section>

          <app-app-section />

          <app-agents-section [agents]="security.agents" (changed)="reload()" />

          <section class="grid grid-cols-[minmax(0,1fr)] gap-3 py-5" aria-labelledby="activity">
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1">
              <h2 id="activity" class="text-lg tracking-tight">Activity</h2>
              <p class="text-muted-foreground">
                Sign-ins, prints and changes, by you and by your agents.
              </p>
            </div>
            <a hlmBtn variant="outline" class="h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9" routerLink="/account/activity">
              Show activity
            </a>
          </section>
        </div>
      } @else if (problem(); as text) {
        <p role="alert" class="p-4 text-destructive">{{ text }}</p>
      }
    </div>
  `,
})
export class AccountPage {
  protected readonly login = inject(Login);
  private readonly notifications = inject(Notifications);
  protected readonly day = day;
  protected readonly security = signal<Security | undefined>(undefined);
  protected readonly asked = signal<{ area: Area; question: Question } | undefined>(undefined);
  protected readonly setup = signal<
    { secret: string; address: string; picture: string; cancel: () => void } | undefined
  >(undefined);
  protected readonly recoveryCodes = signal<string[]>([]);
  protected readonly problem = signal('');
  protected readonly busy = signal(false);

  constructor() {
    this.load().catch((error) => this.problem.set(errorText(error)));
  }

  protected askedIn(area: Area) {
    const asked = this.asked();
    return asked?.area === area ? asked : undefined;
  }

  protected changePassword(): void {
    this.ask('password', {
      title: 'Change your password',
      button: 'Change',
      newPassword: true,
      run: async ({ password, newPassword }) => {
        await this.login.changePassword(password, newPassword);
        toast.success('Password changed');
      },
    });
  }

  protected addPasskey(): void {
    this.ask('passkeys', {
      title: 'Add a passkey',
      button: 'Continue',
      name: { label: 'Name of this device', value: deviceName() },
      run: async ({ password, name }) => {
        await this.login.addPasskey(password, name);
        toast.success('Passkey added');
      },
    });
  }

  protected removePasskey({ id, name }: { id: string; name: string }): void {
    this.ask('passkeys', {
      title: `Remove ${name}?`,
      button: 'Remove',
      run: ({ password }) => this.login.removePasskey(id, password),
    });
  }

  protected turnOn(): void {
    this.ask('two-factor', {
      title: 'Set up an authenticator app',
      button: 'Continue',
      run: async ({ password }) => {
        const { secret, address } = await this.login.prepareTwoFactor(password);
        const picture = `data:image/svg+xml,${encodeURIComponent(renderSVG(address, { border: 3 }))}`;
        this.setup.set({ secret, address, picture, cancel: () => this.setup.set(undefined) });
      },
    });
  }

  protected turnOff(): void {
    this.ask('two-factor', {
      title: 'Turn off the authenticator app?',
      button: 'Turn off',
      run: ({ password }) => this.login.turnOffTwoFactor(password),
    });
  }

  protected close(done: boolean): void {
    this.asked.set(undefined);
    if (done) this.reload();
  }

  protected reload(): void {
    this.load().catch(showError);
  }

  protected async confirmTwoFactor(event: Event): Promise<void> {
    const values = valuesOf(event);
    this.busy.set(true);
    this.problem.set('');
    try {
      this.recoveryCodes.set(await this.login.confirmTwoFactor(values('code')));
      this.setup.set(undefined);
      this.reload();
    } catch (error) {
      this.problem.set(errorText(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected saveCodes(): void {
    const link = document.createElement('a');
    link.href = `data:text/plain,${encodeURIComponent(`${this.recoveryCodes().join('\n')}\n`)}`;
    link.download = 'slicer-recovery-codes.txt';
    link.click();
  }

  protected async signOut(): Promise<void> {
    // Signing out matters more than a push service that does not answer.
    await this.notifications.turnOff().catch(() => undefined);
    await this.login.signOut().catch(showError);
  }

  private ask(area: Area, question: Question): void {
    this.problem.set('');
    this.setup.set(undefined);
    this.asked.set({ area, question: { password: true, ...question } });
  }

  private async load(): Promise<void> {
    this.security.set(await this.login.security());
  }
}

function deviceName(): string {
  const known = ['iPhone', 'iPad', 'Android', 'Mac', 'Windows', 'Linux'];
  return known.find((name) => navigator.userAgent.includes(name)) ?? 'This device';
}
