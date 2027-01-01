import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { Router } from '@angular/router';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import type { Proof } from '../api/login';
import { Seal } from '../api/seal';
import type { AskedPrint } from '../api/types';
import { describeSettings, pauseText } from '../jobs/job-settings';
import { CameraView } from '../printer/camera-view';
import { GuardChoice } from '../printer/guard-choice';
import { BackLink } from '../ui/back-link';
import { clock, duration, grams, modelTitle, temperatures } from '../ui/format';
import { PartViewer } from '../viewer/part-viewer';
import { ProofForm } from './proof-form';

const ANSWERED: Record<Exclude<AskedPrint['state'], 'waiting'>, string> = {
  starting: 'The printer is getting this print.',
  started: 'You confirmed this print. It has started.',
  refused: 'You refused this print.',
  expired: 'This request is too old. The agent has to ask again.',
  failed: 'The print did not start.',
};

/** An agent wants to print. Only the owner can start it, and has to prove that they are here. */
@Component({
  selector: 'app-print-request-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLink, CameraView, GuardChoice, HlmCheckbox, PartViewer, ProofForm],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="pane-bar">
      <app-back-link to="/jobs" label="All jobs" />
      <h1 class="pane-title">Print request</h1>
    </div>
    <div class="scroll-area">
      <div
        class="mx-auto grid max-w-md grid-cols-[minmax(0,1fr)] items-start gap-5 px-4 py-5 @3xl:max-w-4xl @3xl:grid-cols-[repeat(2,minmax(0,1fr))]"
      >
        @if (asked(); as asked) {
          <h2 class="text-xl font-semibold tracking-tight wrap-anywhere @3xl:col-span-full">
            {{ asked.agent }} wants to print {{ title() }}
          </h2>
          <div class="grid grid-cols-[minmax(0,1fr)] gap-3 empty:hidden">
            @if (cameras().length) {
              <app-camera-view rounded [printer]="asked.printer" [cameras]="cameras()" />
            }
            @if (modelId(); as modelId) {
              @defer (on immediate) {
                <app-part-viewer
                  class="aspect-video overflow-hidden rounded-xl"
                  [modelId]="modelId"
                  [objects]="objects()"
                  [color]="spool()?.color"
                  [space]="printer()?.space"
                  [pauses]="pauses()"
                />
              } @placeholder {
                <div class="aspect-video rounded-xl bg-linear-to-b from-haze to-background"></div>
              }
            }
          </div>
          <div class="grid grid-cols-[minmax(0,1fr)] gap-5">
            <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 tabular-nums [&_dd]:text-right [&_dd]:wrap-anywhere">
              <dt class="text-muted-foreground">Printer</dt>
              <dd>{{ asked.printer }}</dd>
              @if (facts(); as facts) {
                <dt class="text-muted-foreground">Time</dt>
                <dd>{{ facts.time }}</dd>
                <dt class="text-muted-foreground">Filament</dt>
                <dd>{{ facts.filament }}</dd>
                <dt class="text-muted-foreground">Nozzle</dt>
                <dd>{{ facts.nozzle }}</dd>
                <dt class="text-muted-foreground">Bed</dt>
                <dd>{{ facts.bed }}</dd>
                @if (facts.pauses) {
                  <dt class="text-muted-foreground">Pauses</dt>
                  <dd>{{ facts.pauses }}, until you resume it</dd>
                }
                @if (facts.different) {
                  <dt class="text-muted-foreground">Only here</dt>
                  <dd>{{ facts.different }}</dd>
                }
              }
              <dt class="text-muted-foreground">Asked at</dt>
              <dd>{{ time(asked.askedAt) }}</dd>
            </dl>
            @if (asked.state !== 'waiting') {
              <p role="status">{{ answered[asked.state] }}</p>
              @if (asked.problem) {
                <p class="text-destructive wrap-anywhere">{{ asked.problem }}</p>
              }
            } @else {
              <div>
                <label class="flex min-h-11 items-center gap-3">
                  <hlm-checkbox [checked]="empty()" (checkedChange)="empty.set($event)" />
                  <span class="min-w-0 wrap-anywhere">The {{ plate() }} is on the printer and empty</span>
                </label>
                <label class="flex min-h-11 items-center gap-3">
                  <hlm-checkbox [checked]="loaded()" (checkedChange)="loaded.set($event)" />
                  <span class="min-w-0 wrap-anywhere">{{ spool()?.name ?? 'The right spool' }} is loaded</span>
                </label>
                <app-guard-choice class="mt-2 border-t pt-2" [(on)]="guarded" />
              </div>
              <app-proof-form
                [action]="{ name: 'Start print', busy: 'Starting', refuse: 'Do not print' }"
                [request]="asked.id"
                [allowed]="empty() && loaded()"
                [confirm]="confirm"
                [refuse]="refuse"
              />
            }
          </div>
        } @else if (seal.askedPrints.known()) {
          <p>This request is gone. The agent has to ask again.</p>
        }
      </div>
    </div>
  `,
})
export class PrintRequestPage {
  readonly id = input.required<string>();
  protected readonly seal = inject(Seal);
  private readonly router = inject(Router);
  protected readonly answered = ANSWERED;

  protected readonly asked = computed(() =>
    this.seal.askedPrints().requests.find(({ id }) => id === this.id()),
  );
  protected readonly title = computed(() => {
    const { agent, printer, title } = this.asked() ?? { agent: '', printer: '', title: '' };
    const job = this.job();
    return modelTitle(job?.modelName ?? (agent && title.replace(` on ${printer}`, '')));
  });
  private readonly job = computed(() =>
    this.seal.jobs().find(({ id }) => id === this.asked()?.jobId),
  );
  /** Stays the same while the jobs load again, so that the model does not. */
  protected readonly modelId = computed(() => this.job()?.request.modelId);
  protected readonly objects = computed(() => this.job()?.request.objects);
  protected readonly pauses = computed(() => {
    const job = this.job();
    return (job?.status === 'done' && job.result.pauses) || [];
  });
  protected readonly spool = computed(() =>
    this.seal.spools().find(({ id }) => id === this.asked()?.spoolId),
  );
  private readonly printer = computed(() =>
    this.seal.printers().find(({ name }) => name === this.asked()?.printer),
  );
  protected readonly plate = computed(() => this.job()?.request.plate ?? 'plate');
  protected readonly cameras = computed(() => {
    const printer = this.printer();
    return printer?.online ? printer.status.cameras : [];
  });
  protected readonly facts = computed(() => {
    const job = this.job();
    if (job?.status !== 'done') return undefined;
    const { printSeconds, filamentGrams, nozzleTemperature, bedTemperature } = job.result;
    return {
      time: duration(printSeconds),
      filament: `${grams(filamentGrams)} of ${this.spool()?.name ?? 'a spool'}`,
      nozzle: temperatures(nozzleTemperature),
      bed: temperatures(bedTemperature),
      pauses: pauseText(this.pauses()),
      different: describeSettings(job.request),
    };
  });

  /** What was ticked counts for this request only. Another one opens in the same page. */
  protected readonly empty = linkedSignal({ source: this.id, computation: () => false });
  protected readonly loaded = linkedSignal({ source: this.id, computation: () => false });
  protected readonly guarded = linkedSignal({ source: this.id, computation: () => false });

  protected time(date: string): string {
    return clock(new Date(date));
  }

  protected readonly confirm = async (proof: Proof): Promise<void> => {
    await this.seal.confirmPrint(this.id(), proof, this.guarded());
    toast.success(`${this.title()} is printing`);
    await this.router.navigateByUrl('/printer');
  };
  protected readonly refuse = () => this.seal.refusePrint(this.id());
}
