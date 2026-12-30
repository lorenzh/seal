import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal } from '@angular/core';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { errorText, Seal } from '../api/seal';
import type { Diagnostics } from '../api/types';
import { clock, day, fileSize } from '../ui/format';
import { SettingsPane } from './settings-pane';

/** Turns on the developer mode, and shows how the server is doing. */
@Component({
  selector: 'app-developer-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmCheckbox, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane name="Developer">
      @if (seal.settings()) {
        <label class="flex min-h-11 items-center gap-3">
          <hlm-checkbox [checked]="on()" (checkedChange)="turn($event)" />
          <span class="min-w-0 flex-1">
            Developer mode
            <span class="block text-sm text-muted-foreground">
              Shows raw data on jobs, printers and checks, and how the server is doing here.
            </span>
          </span>
        </label>
      }
      @for (group of groups(); track group.name) {
        <section class="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h2 class="text-lg tracking-tight">{{ group.name }}</h2>
          <dl class="divide-y rounded-xl border">
            @for (fact of group.facts; track fact[0]) {
              <div class="flex flex-wrap justify-between gap-x-3 px-3 py-2">
                <dt class="text-muted-foreground wrap-anywhere">{{ fact[0] }}</dt>
                <dd class="tabular-nums wrap-anywhere">{{ fact[1] }}</dd>
              </div>
            }
          </dl>
        </section>
      }
      @if (problem(); as text) {
        <p role="alert" class="text-destructive">{{ text }}</p>
      }
    </app-settings-pane>
  `,
})
export class DeveloperPage {
  protected readonly seal = inject(Seal);
  protected readonly on = linkedSignal(() => this.seal.developer());
  private readonly diagnostics = httpResource<Diagnostics>(() =>
    this.seal.developer() ? '/api/diagnostics' : undefined,
  );
  protected readonly problem = computed(() =>
    this.diagnostics.status() === 'error' ? errorText(this.diagnostics.error()) : '',
  );
  protected readonly groups = computed(() => {
    if (!this.diagnostics.hasValue()) return [];
    const { startedAt, versions, memoryBytes, storage } = this.diagnostics.value();
    return [
      {
        name: 'Server',
        facts: [
          ['Running since', `${day(startedAt)}, ${clock(new Date(startedAt))}`],
          ['Memory', fileSize(memoryBytes)],
          ['OrcaSlicer', versions.orca],
          ['Bun', versions.bun],
          ['SQLite', versions.sqlite],
        ],
      },
      {
        name: 'Storage',
        facts: storage.map(({ name, bytes }) => [name, bytes ? fileSize(bytes) : 'Empty']),
      },
    ];
  });

  protected async turn(developer: boolean): Promise<void> {
    this.on.set(developer);
    const saved = await this.seal.save(() => this.seal.changeSettings({ developer }));
    if (!saved) this.on.set(this.seal.developer());
  }
}
