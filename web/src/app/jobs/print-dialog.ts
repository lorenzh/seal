import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { HlmDialogTitle } from '@spartan-ng/helm/dialog';
import { errorText, Slicer } from '../api/slicer';
import type { Job, PrintPlan, Spool } from '../api/types';
import { GuardChoice } from '../printer/guard-choice';
import { duration, grams, modelTitle, temperatures } from '../ui/format';
import { describeSettings, pauseText } from './job-settings';

export type PrintDialogContext = {
  job: Extract<Job, { status: 'done' }>;
  printer: string;
  plate: string;
  spool: Spool;
};

/** The last question before the printer heats up. The two checks are what the server cannot see. */
@Component({
  selector: 'app-print-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GuardChoice, HlmButton, HlmCheckbox, HlmDialogTitle],
  host: { class: 'grid gap-4' },
  template: `
    <h2 hlmDialogTitle class="pr-10">Print {{ title }}?</h2>
    <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 tabular-nums [&_dd]:text-right">
      <dt class="text-muted-foreground">Printer</dt>
      <dd>{{ context.printer }}</dd>
      <dt class="text-muted-foreground">Time</dt>
      <dd>{{ time }}</dd>
      <dt class="text-muted-foreground">Filament</dt>
      <dd>{{ used }}, {{ left }} stay on the spool</dd>
      <dt class="text-muted-foreground">Nozzle</dt>
      <dd>{{ nozzle }}</dd>
      <dt class="text-muted-foreground">Bed</dt>
      <dd>{{ bed }}</dd>
      @if (pauses) {
        <dt class="text-muted-foreground">Pauses</dt>
        <dd>{{ pauses }}, until you resume it</dd>
      }
      @if (different) {
        <dt class="text-muted-foreground">Only here</dt>
        <dd class="min-w-0 wrap-anywhere">{{ different }}</dd>
      }
    </dl>
    <div>
      <label class="flex min-h-11 items-center gap-3">
        <hlm-checkbox [checked]="empty()" (checkedChange)="empty.set($event)" />
        The {{ context.plate }} is on the printer and empty
      </label>
      <label class="flex min-h-11 items-center gap-3">
        <hlm-checkbox [checked]="loaded()" (checkedChange)="loaded.set($event)" />
        {{ context.spool.name }} is loaded
      </label>
      <app-guard-choice class="mt-2 border-t pt-2" [(on)]="guarded" />
    </div>
    @if (problem(); as text) {
      <p role="alert" class="text-destructive">{{ text }}</p>
    }
    <div class="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
      <button hlmBtn variant="outline" (click)="dialog.close()">Cancel</button>
      <button hlmBtn [disabled]="!ready()" (click)="start()">
        {{ starting() ? 'Starting' : 'Start print' }}
      </button>
    </div>
  `,
})
export class PrintDialog {
  protected readonly context = injectBrnDialogContext<PrintDialogContext>();
  protected readonly dialog = inject(BrnDialogRef);
  private readonly slicer = inject(Slicer);
  private readonly result = this.context.job.result;

  protected readonly title = modelTitle(this.context.job.modelName);
  protected readonly time = duration(this.result.printSeconds);
  protected readonly used = grams(this.result.filamentGrams);
  protected readonly left = grams(this.context.spool.remainingGrams - this.result.filamentGrams);
  protected readonly nozzle = temperatures(this.result.nozzleTemperature);
  protected readonly bed = temperatures(this.result.bedTemperature);

  protected readonly pauses = pauseText(this.result.pauses ?? []);
  protected readonly different = describeSettings(this.context.job.request);

  protected readonly empty = signal(false);
  protected readonly loaded = signal(false);
  protected readonly guarded = signal(false);
  protected readonly starting = signal(false);
  protected readonly problem = signal('');
  private readonly plan = signal<PrintPlan | undefined>(undefined);
  protected readonly ready = computed(
    () => this.empty() && this.loaded() && !!this.plan() && !this.starting(),
  );

  private readonly request = {
    jobId: this.context.job.id,
    printer: this.context.printer,
    spoolId: this.context.spool.id,
  };

  constructor() {
    this.slicer.preparePrint(this.request).then(
      (plan) => this.plan.set(plan),
      (error) => this.problem.set(errorText(error)),
    );
  }

  protected async start(): Promise<void> {
    const plan = this.plan();
    if (!plan || !this.ready()) return;
    this.starting.set(true);
    this.problem.set('');
    try {
      await this.slicer.startPrint(this.request, plan.confirmationCode, this.guarded());
      toast.success(`${this.title} is printing`);
      this.dialog.close();
    } catch (error) {
      // The code is used up. Another try has to begin with new checks.
      this.plan.set(undefined);
      this.problem.set(errorText(error));
    } finally {
      this.starting.set(false);
    }
  }
}
