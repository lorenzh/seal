import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { type AgentRequest, Login } from '../api/login';
import { errorText } from '../api/slicer';
import { SkyStrip } from '../sky/sky-strip';

/** Asks the owner whether an agent may connect. The agent opened this page. */
@Component({
  selector: 'app-connect-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmCheckbox, SkyStrip],
  host: { class: 'grid h-dvh grid-cols-[minmax(0,1fr)] overflow-y-auto p-2' },
  template: `
    <main class="m-auto w-full max-w-sm overflow-hidden rounded-2xl bg-background">
      <app-sky-strip class="h-24" />
      <div class="grid grid-cols-[minmax(0,1fr)] gap-4 p-5">
        @if (agent(); as agent) {
          <h1 class="text-xl font-semibold tracking-tight wrap-anywhere">
            Let {{ agent.name }} use slicer?
          </h1>
          <dl class="grid grid-cols-[minmax(0,1fr)] gap-2 text-sm">
            <div>
              <dt class="text-muted-foreground">Comes from</dt>
              <dd class="font-mono wrap-anywhere">{{ agent.site ?? 'unknown' }}</dd>
            </div>
            <div>
              <dt class="text-muted-foreground">Sends you back to</dt>
              <dd class="font-mono wrap-anywhere">{{ returnsTo(agent) }}</dd>
            </div>
          </dl>
          <div class="grid grid-cols-[minmax(0,1fr)] gap-1">
            <p>
              It can see everything here, slice models, and change profiles and spools. It cannot change
              how you sign in, and no print starts without you.
            </p>
            <label class="flex min-h-11 items-center gap-3">
              <hlm-checkbox [checked]="mayPrint()" (checkedChange)="mayPrint.set($event)" />
              It may also ask you for prints
            </label>
          </div>
          @if (problem(); as text) {
            <p role="alert" class="text-destructive">{{ text }}</p>
          }
          <div class="grid grid-cols-[minmax(0,1fr)] gap-2">
            <button hlmBtn [disabled]="busy()" (click)="answer(true)">Allow</button>
            <button hlmBtn variant="outline" [disabled]="busy()" (click)="answer(false)">
              Do not allow
            </button>
          </div>
          <p class="text-sm text-muted-foreground">
            Only allow this if you just started it yourself. You can take it back on the Account page.
          </p>
        } @else if (problem(); as text) {
          <h1 class="text-xl font-semibold tracking-tight">This did not work</h1>
          <p role="alert" class="wrap-anywhere">{{ text }}</p>
          <a hlmBtn variant="outline" href="/account">Open slicer</a>
        }
      </div>
    </main>
  `,
})
export class ConnectPage {
  private readonly login = inject(Login);
  private readonly query = location.search.slice(1);
  protected readonly agent = signal<AgentRequest | undefined>(undefined);
  protected readonly mayPrint = signal(false);
  protected readonly problem = signal('');
  protected readonly busy = signal(false);

  constructor() {
    const refused = new URLSearchParams(this.query).get('error_description');
    if (refused) this.problem.set(`The agent asked in a wrong way: ${refused}`);
    else {
      this.login.agentRequest(this.query).then(
        (agent) => this.agent.set(agent),
        (error) => this.problem.set(errorText(error)),
      );
    }
  }

  protected returnsTo({ returnsTo }: AgentRequest): string {
    const here = returnsTo?.startsWith('localhost:') || returnsTo?.startsWith('127.0.0.1:');
    return here ? `a program on this device (${returnsTo})` : (returnsTo ?? 'unknown');
  }

  protected async answer(allow: boolean): Promise<void> {
    this.busy.set(true);
    this.problem.set('');
    try {
      location.href = await this.login.answerAgent(this.query, allow, this.mayPrint());
    } catch (error) {
      this.problem.set(errorText(error));
      this.busy.set(false);
    }
  }
}
