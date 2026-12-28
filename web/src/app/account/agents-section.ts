import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { type AgentAccess, Login } from '../api/login';
import { showError } from '../api/slicer';
import { day } from '../ui/format';
import { type Question, QuestionForm } from './question-form';

/** The agents that have access, and what each one may do. */
@Component({
  selector: 'app-agents-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmCheckbox, QuestionForm],
  template: `
    <section class="grid grid-cols-[minmax(0,1fr)] gap-3 py-5" aria-labelledby="agents">
      <div class="grid grid-cols-[minmax(0,1fr)] gap-1">
        <h2 id="agents" class="text-lg tracking-tight">Agents</h2>
        <p class="text-muted-foreground">
          @if (signIn) {
            Give your agent this address. It opens a page here that asks you first.
          } @else {
            Give your agent this address and a key.
          }
        </p>
        <p class="font-mono text-sm wrap-anywhere select-all">{{ address }}</p>
      </div>
      @if (agents().length) {
        <ul class="divide-y rounded-xl border">
          @for (agent of agents(); track agent.id) {
            <li class="grid grid-cols-[minmax(0,1fr)] gap-1 px-3 py-2">
              @if (removing() === agent.id) {
                <app-question-form
                  class="my-1"
                  [question]="removal(agent)"
                  (closed)="close($event)"
                />
              } @else {
                <div class="flex flex-wrap items-center gap-x-3">
                  <span class="min-w-0 flex-1 basis-32 wrap-anywhere">
                    <span class="font-medium">{{ agent.name }}</span>
                    <span class="block text-sm text-muted-foreground">{{ about(agent) }}</span>
                  </span>
                  <button
                    hlmBtn
                    variant="ghost"
                    [attr.aria-label]="'Remove ' + agent.name"
                    (click)="removing.set(agent.id)"
                  >
                    Remove
                  </button>
                </div>
                <label class="flex min-h-11 items-center gap-3">
                  <hlm-checkbox
                    [checked]="agent.mayPrint"
                    (checkedChange)="change(agent, $event)"
                  />
                  <span>May ask for prints<span class="sr-only">, {{ agent.name }}</span></span>
                </label>
              }
            </li>
          }
        </ul>
      } @else {
        <p>No agent has access.</p>
      }
      @if (key(); as key) {
        <div class="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl bg-muted p-4">
          <p>Copy this key now, it is not shown again.</p>
          <p class="font-mono text-sm wrap-anywhere select-all">{{ key }}</p>
          <div class="flex flex-wrap gap-2">
            <button hlmBtn variant="outline" (click)="copy(key)">Copy</button>
            <button hlmBtn (click)="this.key.set('')">I have saved it</button>
          </div>
        </div>
      } @else if (adding()) {
        <app-question-form [question]="addition" (closed)="close($event)" />
      } @else {
        <button
          hlmBtn
          variant="outline"
          class="h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9"
          (click)="adding.set(true)"
        >
          Add a key
        </button>
      }
    </section>
  `,
})
export class AgentsSection {
  private readonly login = inject(Login);
  readonly agents = input.required<AgentAccess[]>();
  readonly changed = output();
  protected readonly address = `${location.origin}/mcp`;
  /** Agents can only sign in through the browser on HTTPS addresses. */
  protected readonly signIn = isSecureContext;
  protected readonly adding = signal(false);
  protected readonly removing = signal('');
  protected readonly key = signal('');

  protected readonly addition: Question = {
    title: 'Add a key for an agent or a script',
    button: 'Add',
    password: true,
    name: { label: 'Name', value: '' },
    mayPrint: true,
    run: async ({ password, name, mayPrint }) =>
      this.key.set(await this.login.addAgentKey(password, name, mayPrint)),
  };

  protected removal({ id, name }: AgentAccess): Question {
    return {
      title: `Remove ${name}? It loses access at once.`,
      button: 'Remove',
      run: () => this.login.removeAgent(id),
    };
  }

  protected about({ hasKey, addedAt, lastUsedAt }: AgentAccess): string {
    const used = lastUsedAt ? `last used ${day(lastUsedAt)}` : 'not used yet';
    return `${hasKey ? 'With a key' : 'Signed in'}, added ${day(addedAt)}, ${used}`;
  }

  protected async change(agent: AgentAccess, mayPrint: boolean): Promise<void> {
    await this.login.changeAgent(agent.id, mayPrint).catch(showError);
    this.changed.emit();
  }

  protected copy(key: string): void {
    // Browsers have no clipboard on addresses without HTTPS.
    const copied = navigator.clipboard?.writeText(key) ?? Promise.reject();
    copied.then(
      () => toast.success('Key copied'),
      () => toast.error('Select the key and copy it by hand'),
    );
  }

  protected close(done: boolean): void {
    this.adding.set(false);
    this.removing.set('');
    if (done) this.changed.emit();
  }
}
