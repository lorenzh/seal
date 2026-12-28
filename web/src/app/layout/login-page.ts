import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideFingerprint } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { Login, wasCancelled } from '../api/login';
import { errorText } from '../api/slicer';
import { SkyStrip } from '../sky/sky-strip';

/** Signs in, or lets the owner choose the first password. */
@Component({
  selector: 'app-login-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmInput, HlmLabel, NgIcon, SkyStrip],
  providers: [provideIcons({ lucideFingerprint })],
  host: { class: 'grid h-dvh grid-cols-[minmax(0,1fr)] overflow-y-auto p-2' },
  template: `
    <main class="m-auto w-full max-w-sm overflow-hidden rounded-2xl bg-background">
      <app-sky-strip class="h-24" />
      <div class="grid grid-cols-[minmax(0,1fr)] gap-4 p-5">
        <h1 class="flex items-center gap-2.5 text-xl font-semibold tracking-tight">
          <img src="favicon.svg" alt="" class="size-6" />slicer
        </h1>
        @if (login.state() === 'unreachable') {
          <p role="alert">The server cannot be reached. This page keeps trying.</p>
        } @else {
          <form class="grid grid-cols-[minmax(0,1fr)] gap-4" (submit)="submit($event)">
            @if (isNew()) {
              <p class="text-muted-foreground">
                Choose a password. The setup code is in the log of the server.
              </p>
              <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                <label hlmLabel for="setup-code">Setup code</label>
                <input hlmInput id="setup-code" name="setup-code" autocomplete="off" required />
              </div>
            }
            @if (connecting) {
              <p>Sign in to decide whether an agent may connect.</p>
            }
            <!-- Password managers want a name to save the password under. -->
            <input class="hidden" name="username" autocomplete="username" value="slicer" readonly />
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5" [class.hidden]="codeNeeded()">
              <label hlmLabel for="password">Password</label>
              <input
                hlmInput
                id="password"
                name="password"
                type="password"
                required
                [autocomplete]="isNew() ? 'new-password' : 'current-password'"
                [attr.minlength]="isNew() ? 12 : null"
                [attr.aria-describedby]="isNew() ? 'password-rule' : null"
              />
              @if (isNew()) {
                <p id="password-rule" class="text-sm text-muted-foreground">
                  At least 12 characters.
                </p>
              }
            </div>
            @if (codeNeeded()) {
              <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                <label hlmLabel for="code">Code from your authenticator app</label>
                <input
                  hlmInput
                  id="code"
                  name="code"
                  autocomplete="one-time-code"
                  autocapitalize="characters"
                  required
                  aria-describedby="code-rule"
                />
                <p id="code-rule" class="text-sm text-muted-foreground">
                  A recovery code works too.
                </p>
              </div>
            }
            @if (problem(); as text) {
              <p role="alert" class="text-destructive">{{ text }}</p>
            }
            <button hlmBtn type="submit" [disabled]="busy()">
              {{ isNew() ? 'Save and sign in' : 'Sign in' }}
            </button>
          </form>
          @if (!isNew() && login.passkeysWork()) {
            <button
              hlmBtn
              variant="outline"
              class="h-auto min-h-11 whitespace-normal lg:min-h-9"
              [disabled]="busy()"
              (click)="usePasskey()"
            >
              <ng-icon name="lucideFingerprint" class="text-lg" aria-hidden="true" />
              Use a passkey
            </button>
          }
        }
      </div>
    </main>
  `,
})
export class LoginPage {
  protected readonly login = inject(Login);
  protected readonly isNew = computed(() => this.login.state() === 'new');
  protected readonly connecting = location.pathname === '/connect';
  protected readonly codeNeeded = signal(false);
  protected readonly problem = signal('');
  protected readonly busy = signal(false);

  protected submit(event: Event): Promise<void> {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    // Read from the form itself: password managers do not always tell the page what they filled in.
    const values = new FormData(form);
    const text = (name: string) => String(values.get(name) ?? '');
    return this.run(async () => {
      if (this.isNew()) return this.login.setUp(text('setup-code'), text('password'));
      if (await this.login.signIn(text('password'), text('code'))) {
        this.codeNeeded.set(true);
        setTimeout(() => form.querySelector<HTMLElement>('#code')?.focus());
      }
    });
  }

  protected usePasskey(): Promise<void> {
    return this.run(() => this.login.signInWithPasskey());
  }

  private async run(task: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.problem.set('');
    try {
      await task();
    } catch (error) {
      if (!wasCancelled(error)) this.problem.set(errorText(error));
    } finally {
      this.busy.set(false);
    }
  }
}
