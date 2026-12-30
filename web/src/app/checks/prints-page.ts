import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  linkedSignal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { errorText, Slicer } from '../api/slicer';
import type { CheckedPrint, Checks } from '../api/types';
import { BackLink } from '../ui/back-link';
import { clock, day, modelTitle } from '../ui/format';
import { resultOf, scoreText } from './verdict';

const REFRESH_MS = 15_000;

/** Every job that slicer looked at while it printed. Its checks are one page further. */
@Component({
  selector: 'app-checked-prints-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLink, HlmButton, RouterLink],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="pane-bar">
      <app-back-link class="lg:block!" to="/printer" label="Back to the printers" />
      <h1 class="pane-title">Checks</h1>
      <a hlmBtn variant="outline" routerLink="/settings/monitoring">Settings</a>
    </div>
    <div class="scroll-area">
      <div class="mx-auto grid max-w-4xl grid-cols-[minmax(0,1fr)] px-4 py-5">
        <p class="max-w-prose text-muted-foreground">
          What TypeSafe answered about your prints. {{ pauses() ? 'When a second check agrees, slicer tells you, and pauses the print for the problems you chose.' : 'slicer only tells you about it, the print goes on.' }}
        </p>
        @for (line of score(); track line) {
          <p class="mt-3">{{ line }}</p>
        }
        <ul class="mt-3 divide-y">
          @for (print of prints(); track print.file) {
            <li>
              <a
                class="flex min-h-11 flex-wrap items-baseline gap-x-3 rounded-lg py-4 outline-none focus-visible:ring-3"
                routerLink="/printer/checks/print"
                [queryParams]="{ file: print.file }"
              >
                <span class="min-w-0 flex-1 basis-48 text-lg tracking-tight wrap-anywhere">{{ print.title }}</span>
                <span class="text-sm text-muted-foreground tabular-nums">{{ print.when }}</span>
                <span class="basis-full text-sm wrap-anywhere" [class]="print.bad ? 'text-destructive' : 'text-muted-foreground'">
                  {{ print.text }}
                </span>
              </a>
            </li>
          } @empty {
            @if (loaded()) {
              <li class="py-5">
                No checks yet. Turn on the monitoring in the
                <a class="text-blue underline underline-offset-3" routerLink="/settings/monitoring">settings</a>,
                or try it there once.
              </li>
            }
          }
        </ul>
        @if (problem(); as text) {
          <p role="alert" class="text-destructive">{{ text }}</p>
        }
      </div>
    </div>
  `,
})
export class CheckedPrintsPage {
  private readonly slicer = inject(Slicer);
  private readonly resource = httpResource<CheckedPrint[]>(() => '/api/inspections/prints');
  /** The score counts all checks, so one of them is enough to read it. */
  private readonly newest = httpResource<Checks>(() => ({
    url: '/api/inspections',
    params: { limit: '1' },
  }));
  /** Stays while it loads again. */
  private readonly known = linkedSignal<CheckedPrint[] | undefined, CheckedPrint[] | undefined>({
    source: () => (this.resource.hasValue() ? this.resource.value() : undefined),
    computation: (value, previous) => value ?? previous?.value,
  });
  protected readonly loaded = computed(() => !!this.known());
  protected readonly pauses = computed(() => !!this.slicer.settings()?.monitoring.pause);
  protected readonly score = computed(() =>
    scoreText(this.newest.hasValue() ? this.newest.value().score : undefined),
  );
  protected readonly problem = computed(() =>
    this.resource.status() === 'error' ? errorText(this.resource.error()) : '',
  );
  protected readonly prints = computed(() =>
    (this.known() ?? []).map((print) => ({
      ...{ file: print.file, title: modelTitle(print.file) || 'Tried without a print' },
      ...{ when: `${day(print.lastAt)}, ${clock(new Date(print.lastAt))}`, ...resultOf(print) },
    })),
  );

  constructor() {
    const timer = setInterval(() => !document.hidden && this.resource.reload(), REFRESH_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
