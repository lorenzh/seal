import { ChangeDetectionStrategy, Component, inject, linkedSignal } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { Seal } from '../api/seal';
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
          chat may still show it until you reconnect. The tools for deleting are off until you turn them on.
        </p>
        <p class="text-sm text-muted-foreground">
          A key also opens the web API of Seal, so this is no lock against an agent that has one. Only
          deleting is locked there too, and printing, moving and heating always need your yes.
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
  protected readonly topics = linkedSignal(() => this.seal.settings()?.tools ?? []);

  protected anyOff({ tools }: ToolTopic): boolean {
    return tools.some((tool) => !tool.on);
  }

  protected chooseAll(topic: ToolTopic): Promise<void> {
    const names = topic.tools.map(({ name }) => name);
    return this.choose(names, this.anyOff(topic));
  }

  protected async choose(names: string[], on: boolean): Promise<void> {
    const tools = Object.fromEntries(names.map((name) => [name, on]));
    this.topics.update((topics) =>
      topics.map((topic) => ({
        ...topic,
        tools: topic.tools.map((tool) => (names.includes(tool.name) ? { ...tool, on } : tool)),
      })),
    );
    if (await this.seal.save(() => this.seal.changeSettings({ tools }))) return;
    this.topics.set(this.seal.settings()?.tools ?? []);
  }
}
