import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { renderSVG } from 'uqr';
import { Login, type Security, wasCancelled } from '../api/login';
import { errorText, showError } from '../api/slicer';
import { day } from '../ui/format';

/** A change that needs the password once more. */
type Question = {
  area: 'passkeys' | 'two-factor';
  title: string;
  button: string;
  /** Asks for a name too, with this suggestion. */
  name?: string;
  run: (password: string, name: string) => Promise<unknown>;
};

/** How the owner signs in, and who else may use the server. */
@Component({
  selector: 'app-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmInput, HlmLabel, NgTemplateOutlet],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="pane-bar">
      <h1 class="pane-title">Account</h1>
      <button hlmBtn variant="outline" (click)="signOut()">Sign out</button>
    </div>
    <div class="scroll-area">
      @if (security(); as security) {
        <div class="mx-auto grid max-w-2xl grid-cols-[minmax(0,1fr)] divide-y px-4">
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
            @if (question()?.area === 'passkeys') {
              <ng-container [ngTemplateOutlet]="confirm" />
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
            } @else if (question()?.area === 'two-factor') {
              <ng-container [ngTemplateOutlet]="confirm" />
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

          <section class="grid grid-cols-[minmax(0,1fr)] gap-3 py-5" aria-labelledby="agents">
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1">
              <h2 id="agents" class="text-lg tracking-tight">Agents</h2>
              <p class="text-muted-foreground">
                Each one has a token of its own. Add and remove them on the server.
              </p>
            </div>
            <ul class="grid grid-cols-[minmax(0,1fr)] gap-2">
              @for (token of security.tokens; track token.name) {
                <li class="wrap-anywhere">
                  <span class="font-medium">{{ token.name }}</span>
                  <span class="text-muted-foreground">, added {{ day(token.addedAt) }}</span>
                </li>
              } @empty {
                <li>No agent has access.</li>
              }
            </ul>
          </section>
        </div>
      } @else if (problem(); as text) {
        <p role="alert" class="p-4 text-destructive">{{ text }}</p>
      }
    </div>

    <ng-template #confirm>
      @if (question(); as question) {
        <form class="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-xl bg-muted p-4" (submit)="answer($event, question)">
          <h3 class="font-medium">{{ question.title }}</h3>
          @if (question.name !== undefined) {
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <label hlmLabel for="name">Name of this device</label>
              <input
                hlmInput
                id="name"
                name="name"
                class="bg-background"
                maxlength="60"
                autocomplete="off"
                [value]="question.name"
              />
            </div>
          }
          <input class="hidden" name="username" autocomplete="username" value="slicer" readonly />
          <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <label hlmLabel for="password">Your password</label>
            <input
              hlmInput
              id="password"
              name="password"
              type="password"
              class="bg-background"
              autocomplete="current-password"
              required
            />
          </div>
          @if (problem(); as text) {
            <p role="alert" class="text-destructive">{{ text }}</p>
          }
          <div class="flex flex-wrap gap-2">
            <button hlmBtn type="submit" [disabled]="busy()">{{ question.button }}</button>
            <button hlmBtn type="button" variant="ghost" (click)="ask(undefined)">Cancel</button>
          </div>
        </form>
      }
    </ng-template>
  `,
})
export class AccountPage {
  protected readonly login = inject(Login);
  protected readonly day = day;
  protected readonly security = signal<Security | undefined>(undefined);
  protected readonly question = signal<Question | undefined>(undefined);
  protected readonly setup = signal<
    { secret: string; address: string; picture: string; cancel: () => void } | undefined
  >(undefined);
  protected readonly recoveryCodes = signal<string[]>([]);
  protected readonly problem = signal('');
  protected readonly busy = signal(false);

  constructor() {
    this.load().catch((error) => this.problem.set(errorText(error)));
  }

  protected ask(question: Question | undefined): void {
    this.problem.set('');
    this.setup.set(undefined);
    this.question.set(question);
    if (question) setTimeout(() => document.getElementById('password')?.focus());
  }

  protected addPasskey(): void {
    this.ask({
      area: 'passkeys',
      title: 'Add a passkey',
      button: 'Continue',
      name: deviceName(),
      run: async (password, name) => {
        await this.login.addPasskey(password, name);
        toast.success('Passkey added');
      },
    });
  }

  protected removePasskey({ id, name }: { id: string; name: string }): void {
    this.ask({
      area: 'passkeys',
      title: `Remove ${name}?`,
      button: 'Remove',
      run: (password) => this.login.removePasskey(id, password),
    });
  }

  protected turnOn(): void {
    this.ask({
      area: 'two-factor',
      title: 'Set up an authenticator app',
      button: 'Continue',
      run: async (password) => {
        const { secret, address } = await this.login.prepareTwoFactor(password);
        const picture = `data:image/svg+xml,${encodeURIComponent(renderSVG(address, { border: 3 }))}`;
        this.setup.set({ secret, address, picture, cancel: () => this.setup.set(undefined) });
      },
    });
  }

  protected turnOff(): void {
    this.ask({
      area: 'two-factor',
      title: 'Turn off the authenticator app?',
      button: 'Turn off',
      run: (password) => this.login.turnOffTwoFactor(password),
    });
  }

  protected answer(event: Event, question: Question): Promise<void> {
    const values = valuesOf(event);
    return this.run(async () => {
      await question.run(values('password'), values('name'));
      this.question.set(undefined);
    });
  }

  protected confirmTwoFactor(event: Event): Promise<void> {
    const values = valuesOf(event);
    return this.run(async () => {
      this.recoveryCodes.set(await this.login.confirmTwoFactor(values('code')));
      this.setup.set(undefined);
    });
  }

  protected saveCodes(): void {
    const link = document.createElement('a');
    link.href = `data:text/plain,${encodeURIComponent(`${this.recoveryCodes().join('\n')}\n`)}`;
    link.download = 'slicer-recovery-codes.txt';
    link.click();
  }

  protected signOut(): Promise<void> {
    return this.login.signOut().catch(showError);
  }

  private async run(task: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.problem.set('');
    try {
      await task();
      await this.load();
    } catch (error) {
      if (!wasCancelled(error)) this.problem.set(errorText(error));
    } finally {
      this.busy.set(false);
    }
  }

  private async load(): Promise<void> {
    this.security.set(await this.login.security());
  }
}

function valuesOf(event: Event): (name: string) => string {
  event.preventDefault();
  const values = new FormData(event.target as HTMLFormElement);
  return (name) => String(values.get(name) ?? '');
}

function deviceName(): string {
  const known = ['iPhone', 'iPad', 'Android', 'Mac', 'Windows', 'Linux'];
  return known.find((name) => navigator.userAgent.includes(name)) ?? 'This device';
}
