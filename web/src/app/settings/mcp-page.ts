import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { Seal, showError } from '../api/seal';
import type { ToolTopic } from '../api/types';
import { SettingsPane } from './settings-pane';

/** Chooses which tools of the MCP server agents have. */
@Component({
  selector: 'app-mcp-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmCheckbox, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane name="MCP">
      <div class="grid grid-cols-[minmax(0,1fr)] gap-2">
        <p>
          Agents work with Seal through these tools. One that you turn off is gone for all agents at once. An open
          chat may still show it until you reconnect.
        </p>
        <p class="text-sm text-muted-foreground">
          This is no lock against an agent with a key: a key also opens the web API of Seal. Printing and
          moving always need your yes.
        </p>
      </div>
      @for (topic of topics(); track topic.topic; let index = $index) {
        <section class="grid grid-cols-[minmax(0,1fr)] gap-1 border-t pt-5" [attr.aria-labelledby]="'topic-' + index">
          <div class="flex flex-wrap items-center gap-x-3">
            <h2 [id]="'topic-' + index" class="min-w-0 flex-1 basis-32 text-lg tracking-tight wrap-anywhere">
              {{ topic.topic }}
            </h2>
            @if (topic.tools.length > 1) {
              <button
                hlmBtn
                variant="ghost"
                [attr.aria-label]="'Turn ' + (anyOff(topic) ? 'on' : 'off') + ' all: ' + topic.topic"
                [disabled]="busy()"
                (click)="chooseAll(topic)"
              >
                {{ anyOff(topic) ? 'All on' : 'All off' }}
              </button>
            }
          </div>
          @for (tool of topic.tools; track tool.name) {
            <label class="flex min-h-11 items-center gap-3 py-1">
              <hlm-checkbox
                [checked]="tool.on"
                [disabled]="busy()"
                (checkedChange)="choose([tool.name], $event)"
              />
              <span class="min-w-0 flex-1">
                {{ tool.about }}
                <span class="block font-mono text-sm text-muted-foreground wrap-anywhere">{{ tool.name }}</span>
              </span>
            </label>
          }
        </section>
      }
    </app-settings-pane>
  `,
})
export class McpPage {
  private readonly seal = inject(Seal);
  protected readonly topics = computed(() => this.seal.settings()?.tools ?? []);
  protected readonly busy = signal(false);

  protected anyOff({ tools }: ToolTopic): boolean {
    return tools.some((tool) => !tool.on);
  }

  protected chooseAll(topic: ToolTopic): Promise<void> {
    const names = topic.tools.map(({ name }) => name);
    return this.choose(names, this.anyOff(topic));
  }

  protected async choose(names: string[], on: boolean): Promise<void> {
    const tools = Object.fromEntries(names.map((name) => [name, on]));
    this.busy.set(true);
    await this.seal.changeSettings({ tools }).catch(showError);
    this.busy.set(false);
  }
}
