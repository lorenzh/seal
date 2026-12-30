import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { type AgentRequest, Login } from '../api/login';
import { errorText } from '../api/seal';
import { BalancingSeal } from '../mascot/balancing-seal';

/** Asks the owner whether an agent may connect. The agent opened this page. */
@Component({
  selector: 'app-connect-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BalancingSeal, HlmButton],
  host: { class: 'grid h-dvh grid-cols-[minmax(0,1fr)] overflow-y-auto p-2' },
  template: `
    <main class="m-auto w-full max-w-sm overflow-hidden rounded-2xl bg-background">
      <app-balancing-seal
        class="h-44"
        [whole]="true"
        [mood]="busy() || !(agent() || problem()) ? 'loading' : 'calm'"
      />
      <div class="grid grid-cols-[minmax(0,1fr)] gap-4 p-5">
        @if (agent(); as agent) {
          <h1 class="text-xl font-semibold tracking-tight wrap-anywhere">
            Let {{ agent.name }} use Seal?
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
          <p>
            It can see everything here, slice models, and change profiles and spools. It can ask you for
            prints, but none starts without you. It cannot change how you sign in.
          </p>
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
            Only allow this if you just started it yourself. You can take it back in the settings.
          </p>
        } @else if (problem(); as text) {
          <h1 class="text-xl font-semibold tracking-tight">This did not work</h1>
          <p role="alert" class="wrap-anywhere">{{ text }}</p>
          <a hlmBtn variant="outline" href="/settings">Open Seal</a>
        }
      </div>
    </main>
  `,
})
export class ConnectPage {
  private readonly login = inject(Login);
  private readonly query = location.search.slice(1);
  protected readonly agent = signal<AgentRequest | undefined>(undefined);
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
      location.href = await this.login.answerAgent(this.query, allow);
    } catch (error) {
      this.problem.set(errorText(error));
      this.busy.set(false);
    }
  }
}
