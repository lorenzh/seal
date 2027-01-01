import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { Login, type Proof, wasCancelled } from '../api/login';
import { errorText, Seal } from '../api/seal';

/** Lets the owner prove that they are here, to say yes to an agent. Or no, which needs no proof. */
@Component({
  selector: 'app-proof-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmInput, HlmLabel],
  template: `
    <form class="grid grid-cols-[minmax(0,1fr)] gap-3" (submit)="submit($event)">
      @if (way() !== 'passkey') {
        <input class="hidden" name="username" autocomplete="username" value="seal" readonly />
        <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <label hlmLabel for="proof">
            {{ way() === 'code' ? 'Code from your authenticator app' : 'Your password' }}
          </label>
          @if (way() === 'code') {
            <input
              hlmInput
              id="proof"
              name="proof"
              inputmode="numeric"
              autocomplete="one-time-code"
              required
            />
          } @else {
            <input
              hlmInput
              id="proof"
              name="proof"
              type="password"
              autocomplete="current-password"
              required
            />
          }
        </div>
      }
      @if (problem(); as text) {
        <p role="alert" class="text-destructive wrap-anywhere">{{ text }}</p>
      }
      <button hlmBtn type="submit" [class]="wrapping" [disabled]="!allowed() || busy()">
        {{
          busy() ? action().busy : way() === 'passkey' ? action().name + ' with passkey' : action().name
        }}
      </button>
      @if (otherWay(); as other) {
        <button hlmBtn type="button" variant="ghost" [class]="wrapping" (click)="chosen.set(other)">
          {{ WAY_NAMES[other] }}
        </button>
      }
      <button
        hlmBtn
        type="button"
        variant="outline"
        [class]="wrapping"
        [disabled]="busy()"
        (click)="run(refuse())"
      >
        {{ action().refuse }}
      </button>
    </form>
  `,
})
export class ProofForm {
  readonly action = input.required<{ name: string; busy: string; refuse: string }>();
  /** The id of what is asked. */
  readonly request = input.required<string>();
  readonly allowed = input(true);
  readonly confirm = input.required<(proof: Proof) => Promise<unknown>>();
  readonly refuse = input.required<() => Promise<unknown>>();
  private readonly seal = inject(Seal);
  private readonly login = inject(Login);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly wrapping = 'h-auto min-h-11 max-w-full whitespace-normal';
  protected readonly WAY_NAMES = {
    passkey: 'Use a passkey instead',
    code: 'Use a code instead',
    password: 'Use your password instead',
  };

  /** The ways to prove that work on the server and in this browser, the best one first. */
  private readonly ways = computed(() =>
    this.seal.askedPrints().prove.filter((way) => way !== 'passkey' || this.login.passkeysWork()),
  );
  protected readonly chosen = signal<keyof typeof this.WAY_NAMES | undefined>(undefined);
  protected readonly way = computed(() => this.chosen() ?? this.ways()[0]);
  protected readonly otherWay = computed(() => this.ways().find((way) => way !== this.way()));
  protected readonly busy = signal(false);
  protected readonly problem = signal('');

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.allowed() || this.busy()) return;
    const typed = String(new FormData(event.target as HTMLFormElement).get('proof') ?? '');
    const asked = this.request();
    await this.run(async () => {
      const proof = await this.proof(typed);
      // A passkey takes a while, and a notification can open another request meanwhile.
      if (this.destroyRef.destroyed || this.request() !== asked) {
        throw new Error('Another request was opened meanwhile. Nothing was confirmed');
      }
      await this.confirm()(proof);
    });
  }

  protected async run(task: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    this.problem.set('');
    try {
      await task();
    } catch (error) {
      if (!wasCancelled(error)) this.problem.set(errorText(error));
      this.seal.refresh();
    } finally {
      this.busy.set(false);
    }
  }

  private async proof(typed: string): Promise<Proof> {
    const way = this.way();
    if (way === 'passkey') return { passkey: await this.login.askPasskey() };
    return way === 'code' ? { code: typed } : { password: typed };
  }
}
