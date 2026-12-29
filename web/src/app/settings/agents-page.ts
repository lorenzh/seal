import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButton } from '@spartan-ng/helm/button';
import { type AgentAccess, Login } from '../api/login';
import { errorText } from '../api/slicer';
import { day } from '../ui/format';
import { type Question, QuestionForm } from './question-form';
import { SettingsPane } from './settings-pane';

/** The agents that have access. */
@Component({
  selector: 'app-agents-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, QuestionForm, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane name="Agents">
      <div class="grid grid-cols-[minmax(0,1fr)] gap-1">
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
              }
            </li>
          }
        </ul>
      } @else if (problem(); as text) {
        <p role="alert" class="text-destructive">{{ text }}</p>
      } @else if (loaded()) {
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
    </app-settings-pane>
  `,
})
export class AgentsPage {
  private readonly login = inject(Login);
  protected readonly agents = signal<AgentAccess[]>([]);
  protected readonly loaded = signal(false);
  protected readonly problem = signal('');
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
    run: async ({ password, name }) => this.key.set(await this.login.addAgentKey(password, name)),
  };

  constructor() {
    this.load();
  }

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
    if (done) this.load();
  }

  private async load(): Promise<void> {
    this.problem.set('');
    try {
      this.agents.set((await this.login.security()).agents);
      this.loaded.set(true);
    } catch (error) {
      this.problem.set(errorText(error));
    }
  }
}
