import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { type LogEntry, Login } from '../api/login';
import { errorText } from '../api/slicer';
import { BackLink } from '../ui/back-link';
import { clock, day } from '../ui/format';
import { actionText } from './log-text';

/** Who did what, the newest first. */
@Component({
  selector: 'app-log-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLink, HlmButton],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="pane-bar">
      <app-back-link class="lg:block" to="/account" label="Back to the account" />
      <h1 class="pane-title">Activity</h1>
    </div>
    <div class="scroll-area">
      <div class="mx-auto grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-5 px-4 py-5">
        @for (group of days(); track group.day) {
          <section class="grid grid-cols-[minmax(0,1fr)] gap-1">
            <h2 class="text-sm text-muted-foreground">{{ group.day }}</h2>
            <ul class="divide-y">
              @for (entry of group.entries; track entry.id) {
                <li class="flex flex-wrap items-baseline gap-x-3 py-2">
                  <span class="min-w-0 flex-1 basis-40 wrap-anywhere">
                    <span class="font-medium">{{ text(entry) }}</span>
                    <span class="block text-sm text-muted-foreground">{{ entry.subject }}</span>
                  </span>
                  <time class="text-sm text-muted-foreground tabular-nums" [attr.datetime]="entry.at">
                    {{ time(entry) }}
                  </time>
                </li>
              }
            </ul>
          </section>
        } @empty {
          @if (loaded()) {
            <p>Nothing happened yet.</p>
          }
        }
        @if (problem(); as text) {
          <p role="alert" class="text-destructive">{{ text }}</p>
        }
        @if (more()) {
          <button hlmBtn variant="outline" class="h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9" (click)="load()">
            Show older
          </button>
        }
      </div>
    </div>
  `,
})
export class LogPage {
  private readonly login = inject(Login);
  private readonly entries = signal<LogEntry[]>([]);
  protected readonly more = signal(false);
  protected readonly loaded = signal(false);
  protected readonly problem = signal('');
  protected readonly text = actionText;
  protected readonly days = computed(() =>
    [...Map.groupBy(this.entries(), ({ at }) => day(at))].map(([name, entries]) => ({
      day: name,
      entries,
    })),
  );

  constructor() {
    this.load();
  }

  protected time({ at }: LogEntry): string {
    return clock(new Date(at));
  }

  protected async load(): Promise<void> {
    this.problem.set('');
    try {
      const { entries, more } = await this.login.log(this.entries().at(-1)?.id);
      this.entries.update((before) => [...before, ...entries]);
      this.more.set(more);
      this.loaded.set(true);
    } catch (error) {
      this.problem.set(errorText(error));
    }
  }
}
