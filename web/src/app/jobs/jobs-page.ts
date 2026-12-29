import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { errorText, Slicer, showError } from '../api/slicer';
import type { Job, Spool } from '../api/types';
import { SectionSwitch } from '../layout/section-switch';
import { day, duration, grams, modelTitle, shortName } from '../ui/format';
import { PartPreview } from '../ui/part-preview';
import { RemoveButton } from '../ui/remove-button';

type Row = {
  id: string;
  modelId: string;
  title: string;
  time: string;
  detail: string;
  failed: boolean;
  /** Not while it is sliced. */
  finished: boolean;
  /** The agent that asks to print it. */
  askedBy?: string;
  color?: string;
};

@Component({
  selector: 'app-jobs-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    HlmButton,
    NgIcon,
    NgTemplateOutlet,
    PartPreview,
    RemoveButton,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    SectionSwitch,
  ],
  providers: [provideIcons({ lucideCheck })],
  host: { class: 'flex min-h-0 flex-1' },
  template: `
    <section class="pane w-full lg:w-68 lg:flex-none lg:border-r" [class.max-lg:hidden]="open()">
      <div class="pane-bar">
        @if (!selecting()) {
          <app-section-switch section="parts" />
        }
        <h1 class="pane-title" [class.max-lg:sr-only]="!selecting()" aria-live="polite">
          {{ selecting() ? chosen().length + ' selected' : 'Jobs' }}
        </h1>
        @if (selecting()) {
          <button hlmBtn variant="outline" (click)="stopSelecting()">Cancel</button>
        } @else {
          @if (groups().length) {
            <button hlmBtn variant="ghost" (click)="selecting.set(true)">Select</button>
          }
        <input #file type="file" accept=".stl" class="hidden" (change)="add(file)" />
        <button hlmBtn [disabled]="uploading()" (click)="file.click()">
          {{ uploading() ? 'Uploading' : 'Add STL' }}
        </button>
        }
      </div>
      <div class="scroll-area p-2">
        @for (group of groups(); track group.title) {
          @if (group.title) {
            <h2 class="px-3 pt-4 pb-1 text-sm font-normal text-muted-foreground">{{ group.title }}</h2>
          }
          <ul>
            @for (row of group.rows; track row.id) {
              <li>
                @if (selecting()) {
                  <button
                    type="button"
                    role="checkbox"
                    class="row w-full text-left disabled:opacity-50"
                    [class.bg-secondary!]="picked().has(row.id)"
                    [attr.aria-checked]="picked().has(row.id)"
                    [disabled]="!row.finished || !!row.askedBy"
                    (click)="toggle(row.id)"
                  >
                    <ng-container [ngTemplateOutlet]="content" [ngTemplateOutletContext]="{ row }" />
                  </button>
                } @else {
                <a
                  class="row"
                  [routerLink]="['/jobs', row.id]"
                  routerLinkActive
                  ariaCurrentWhenActive="page"
                >
                  <ng-container [ngTemplateOutlet]="content" [ngTemplateOutletContext]="{ row }" />
                </a>
                }
              </li>
            }
          </ul>
        } @empty {
          <p class="px-3 py-8 text-center text-muted-foreground">
            {{ slicer.loaded() ? 'Add an STL to slice your first part.' : 'Loading' }}
          </p>
        }
      </div>
      @if (selecting()) {
        <div class="max-h-1/2 flex-none overflow-y-auto border-t p-3">
          @if (chosen().length) {
            <app-remove-button [label]="label()" [title]="question()" [run]="remove" />
          } @else {
            <p class="flex min-h-11 items-center justify-center text-center text-sm text-muted-foreground lg:min-h-9">
              Choose the jobs to delete
            </p>
          }
        </div>
      }
    </section>
    <section class="pane flex-1" [class.max-lg:hidden]="!open()">
      <router-outlet (activate)="open.set(true)" (deactivate)="open.set(false)" />
      @if (!open()) {
        <p class="m-auto text-muted-foreground">Choose a job, or add an STL.</p>
      }
    </section>

    <ng-template #content let-row="row">
      <span class="relative row-span-2">
        <app-part-preview [modelId]="row.modelId" [color]="row.color" />
        @if (selecting()) {
          <span
            class="absolute -top-1 -left-1 flex size-5 items-center justify-center rounded-full border border-input bg-card text-background"
            [class.bg-blue!]="picked().has(row.id)"
            [class.border-blue!]="picked().has(row.id)"
            aria-hidden="true"
          >
            @if (picked().has(row.id)) {
              <ng-icon name="lucideCheck" class="text-xs" />
            }
          </span>
        }
      </span>
      <span class="truncate font-medium">{{ row.title }}</span>
      <span class="text-muted-foreground tabular-nums">{{ row.time }}</span>
      <span
        class="col-span-2 col-start-2 truncate text-sm"
        [class]="
          row.askedBy ? 'text-blue' : row.failed ? 'text-destructive' : 'text-muted-foreground'
        "
        >{{ row.askedBy ? row.askedBy + ' wants to print this' : row.detail }}</span
      >
    </ng-template>
  `,
})
export class JobsPage {
  protected readonly slicer = inject(Slicer);
  private readonly router = inject(Router);
  protected readonly open = signal(false);
  protected readonly uploading = signal(false);

  protected readonly selecting = signal(false);
  protected readonly picked = signal<ReadonlySet<string>>(new Set());
  /** Someone may have deleted a picked job elsewhere. */
  protected readonly chosen = computed(() =>
    this.slicer.jobs().filter(({ id }) => this.picked().has(id)),
  );
  protected readonly label = computed(() => {
    const { length } = this.chosen();
    return `Delete ${length === 1 ? '1 job' : `${length} jobs`}`;
  });
  protected readonly question = computed(() => {
    const calibrations = this.chosen().filter(({ setup }) => setup).length;
    const more = calibrations
      ? ` ${calibrations} of them ${calibrations === 1 ? 'is a calibration, its photos go' : 'are calibrations, their photos go'} too. The values in the profiles stay.`
      : '';
    return `${this.label()} with all G-code? This cannot be undone. The models stay in Files if they are there.${more}`;
  });

  protected readonly groups = computed(() => {
    const prints = new Map(
      this.slicer.spools().flatMap((spool) => spool.prints.map((p) => [p.jobId, p.startedAt])),
    );
    const askedBy = new Map(this.slicer.waitingPrints().map(({ jobId, agent }) => [jobId, agent]));
    const rows = this.slicer.jobs().map((job) => ({
      printed: prints.has(job.id),
      row: {
        ...describe(job, this.slicer.spools(), prints.get(job.id)),
        askedBy: askedBy.get(job.id),
      },
    }));
    return [
      { title: '', rows: rows.filter((r) => !r.printed).map((r) => r.row) },
      { title: 'Printed', rows: rows.filter((r) => r.printed).map((r) => r.row) },
    ].filter((group) => group.rows.length > 0);
  });

  protected toggle(id: string): void {
    this.picked.update((picked) => {
      const next = new Set(picked);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected stopSelecting(): void {
    this.selecting.set(false);
    this.picked.set(new Set());
  }

  /** One after the other. When one cannot go, it and the rest stay selected. */
  protected readonly remove = async (): Promise<void> => {
    const shown = this.router.url.split(/[?#]/)[0];
    for (const { id, modelName } of this.chosen()) {
      try {
        await this.slicer.removeJob(id);
      } catch (error) {
        throw new Error(`${modelTitle(modelName)}: ${errorText(error)}`);
      }
      if (shown === `/jobs/${id}`) await this.router.navigate(['/jobs']);
    }
    this.stopSelecting();
  };

  protected async add(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.uploading.set(true);
    try {
      const { id, name } = await this.slicer.upload(file);
      await this.router.navigate(['/jobs/new'], { queryParams: { model: id, name } });
    } catch (error) {
      showError(error);
    } finally {
      this.uploading.set(false);
    }
  }
}

function describe(job: Job, spools: Spool[], printedAt: string | undefined): Row {
  const used = spools.find((spool) => spool.prints.some((print) => print.jobId === job.id));
  const fitting = spools.filter((spool) => spool.filamentProfile === job.request.filament);
  // Spools of the same filament can have different colours, so none is shown then.
  const colors = new Set(fitting.map((spool) => spool.color));
  const base = {
    id: job.id,
    modelId: job.request.modelId,
    title: modelTitle(job.modelName),
    color: used?.color ?? (colors.size === 1 ? fitting[0]?.color : undefined),
    failed: job.status === 'failed',
    finished: job.status === 'done' || job.status === 'failed',
  };
  if (job.status === 'failed') return { ...base, time: '', detail: `Failed: ${job.error}` };
  if (job.status !== 'done') {
    return { ...base, time: '', detail: job.status === 'running' ? 'Slicing' : 'Waiting' };
  }
  const { printSeconds, filamentGrams } = job.result;
  const about = printedAt ? day(printedAt) : shortName(job.request.filament);
  return { ...base, time: duration(printSeconds), detail: `${about}, ${grams(filamentGrams)}` };
}
