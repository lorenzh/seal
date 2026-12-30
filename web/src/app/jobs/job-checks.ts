import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CheckedPrint } from '../api/types';
import { isFileOf, resultOf } from '../checks/verdict';

/** What the monitoring saw when this job was printed. Nothing when it never looked. */
@Component({
  selector: 'app-job-checks',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    @if (print(); as print) {
      <a
        routerLink="/printer/checks/print"
        [queryParams]="{ file: print.file }"
        class="mx-4 mb-4 flex min-h-11 flex-wrap items-center gap-x-3 rounded-lg outline-none focus-visible:ring-3"
      >
        <span class="min-w-0 flex-1 basis-40 wrap-anywhere" [class]="print.bad ? 'text-destructive' : 'text-muted-foreground'">
          {{ print.text }}
        </span>
        <span class="font-medium text-coral">Checks</span>
      </a>
    }
  `,
})
export class JobChecks {
  readonly job = input.required<string>();
  private readonly prints = httpResource<CheckedPrint[]>(() => '/api/inspections/prints');
  protected readonly print = computed(() => {
    if (!this.prints.hasValue()) return undefined;
    const print = this.prints.value().find(({ file }) => isFileOf(file, this.job()));
    return print && { file: print.file, ...resultOf(print) };
  });
}
