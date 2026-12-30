import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Checks } from '../api/types';
import { verdictOf } from '../checks/verdict';
import { clock } from '../ui/format';

const REFRESH_MS = 15_000;

/** What slicer saw when it last looked at the running print. */
@Component({
  selector: 'app-last-check',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <a
      routerLink="/printer/checks/print"
      [queryParams]="{ file: file() }"
      class="flex min-h-11 flex-wrap items-center gap-x-3 rounded-lg outline-none focus-visible:ring-3"
    >
      <span class="min-w-0 flex-1 basis-40 wrap-anywhere">
        @if (check(); as check) {
          Checked at {{ check.time }}.
          <span [class]="check.bad ? 'text-destructive' : 'text-muted-foreground'">{{ check.text }}</span>
        } @else {
          <span class="text-muted-foreground">slicer has not looked at this print yet</span>
        }
      </span>
      <span class="font-medium text-blue">Checks</span>
    </a>
  `,
})
export class LastCheck {
  readonly printer = input.required<string>();
  readonly file = input.required<string>();
  private readonly resource = httpResource<Checks>(() => ({
    url: '/api/inspections',
    params: { printer: this.printer(), limit: '1' },
  }));
  /** Stays while it loads again. */
  private readonly last = linkedSignal<Checks | undefined, Checks | undefined>({
    source: () => (this.resource.hasValue() ? this.resource.value() : undefined),
    computation: (value, previous) => value ?? previous?.value,
  });
  protected readonly check = computed(() => {
    const { entries: [entry] = [], sure = 1 } = this.last() ?? {};
    if (entry?.file !== this.file()) return undefined;
    return { time: clock(new Date(entry.at)), ...verdictOf(entry, sure) };
  });

  constructor() {
    const timer = setInterval(() => !document.hidden && this.resource.reload(), REFRESH_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
