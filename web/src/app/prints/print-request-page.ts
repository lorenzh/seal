import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { Login, type Proof, wasCancelled } from '../api/login';
import { errorText, Slicer } from '../api/slicer';
import type { AskedPrint } from '../api/types';
import { describeSettings, pauseText } from '../jobs/job-settings';
import { PrinterCamera } from '../printer/printer-camera';
import { BackLink } from '../ui/back-link';
import { clock, duration, grams, modelTitle, temperatures } from '../ui/format';
import { PartViewer } from '../viewer/part-viewer';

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
  imports: [BackLink, HlmButton, HlmCheckbox, HlmInput, HlmLabel, PartViewer, PrinterCamera],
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
            @if (hasCamera()) {
              <app-printer-camera class="rounded-xl" [printer]="asked.printer" />
            }
            @if (modelId(); as modelId) {
              @defer (on immediate) {
                <app-part-viewer
                  class="aspect-video overflow-hidden rounded-xl"
                  [modelId]="modelId"
                  [objects]="objects()"
                  [color]="spool()?.color"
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
              </div>
              <form class="grid grid-cols-[minmax(0,1fr)] gap-3" (submit)="confirm($event)">
                @if (way() !== 'passkey') {
                  <input class="hidden" name="username" autocomplete="username" value="slicer" readonly />
                  <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                    <label hlmLabel for="proof">
                      {{ way() === 'code' ? 'Code from your authenticator app' : 'Your password' }}
                    </label>
                    @if (way() === 'code') {
                      <input
                        hlmInput
                        id="proof"
                        name="proof"
                        inputmode="numeric"
                        autocomplete="one-time-code"
                        required
                      />
                    } @else {
                      <input
                        hlmInput
                        id="proof"
                        name="proof"
                        type="password"
                        autocomplete="current-password"
                        required
                      />
                    }
                  </div>
                }
                @if (problem(); as text) {
                  <p role="alert" class="text-destructive wrap-anywhere">{{ text }}</p>
                }
                <button hlmBtn type="submit" [class]="wrapping" [disabled]="!ready()">
                  {{
                    busy() ? 'Starting' : way() === 'passkey' ? 'Start print with passkey' : 'Start print'
                  }}
                </button>
                @if (otherWay(); as other) {
                  <button hlmBtn type="button" variant="ghost" [class]="wrapping" (click)="chosen.set(other)">
                    {{ WAY_NAMES[other] }}
                  </button>
                }
                <button
                  hlmBtn
                  type="button"
                  variant="outline"
                  [class]="wrapping"
                  [disabled]="busy()"
                  (click)="refuse()"
                >
                  Do not print
                </button>
              </form>
            }
          </div>
        } @else if (slicer.askedPrints.known()) {
          <p>This request is gone. The agent has to ask again.</p>
        }
      </div>
    </div>
  `,
})
export class PrintRequestPage {
  readonly id = input.required<string>();
  protected readonly slicer = inject(Slicer);
  private readonly login = inject(Login);
  private readonly router = inject(Router);
  protected readonly answered = ANSWERED;
  protected readonly wrapping = 'h-auto min-h-11 max-w-full whitespace-normal';
  protected readonly WAY_NAMES = {
    passkey: 'Use a passkey instead',
    code: 'Use a code instead',
    password: 'Use your password instead',
  };

  protected readonly asked = computed(() =>
    this.slicer.askedPrints().requests.find(({ id }) => id === this.id()),
  );
  protected readonly title = computed(() => {
    const { agent, printer, title } = this.asked() ?? { agent: '', printer: '', title: '' };
    const job = this.job();
    return modelTitle(job?.modelName ?? (agent && title.replace(` on ${printer}`, '')));
  });
  private readonly job = computed(() =>
    this.slicer.jobs().find(({ id }) => id === this.asked()?.jobId),
  );
  /** Stays the same while the jobs load again, so that the model does not. */
  protected readonly modelId = computed(() => this.job()?.request.modelId);
  protected readonly objects = computed(() => this.job()?.request.objects);
  protected readonly pauses = computed(() => {
    const job = this.job();
    return (job?.status === 'done' && job.result.pauses) || [];
  });
  protected readonly spool = computed(() =>
    this.slicer.spools().find(({ id }) => id === this.asked()?.spoolId),
  );
  private readonly printer = computed(() =>
    this.slicer.printers().find(({ name }) => name === this.asked()?.printer),
  );
  protected readonly plate = computed(() => this.job()?.request.plate ?? 'plate');
  protected readonly hasCamera = computed(() => {
    const printer = this.printer();
    return !!printer?.online && printer.status.camera;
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

  /** The ways to prove that work on the server and in this browser, the best one first. */
  private readonly ways = computed(() =>
    this.slicer.askedPrints().prove.filter((way) => way !== 'passkey' || this.login.passkeysWork()),
  );
  protected readonly chosen = signal<keyof typeof this.WAY_NAMES | undefined>(undefined);
  protected readonly way = computed(() => this.chosen() ?? this.ways()[0]);
  protected readonly otherWay = computed(() => this.ways().find((way) => way !== this.way()));

  protected readonly empty = signal(false);
  protected readonly loaded = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly ready = computed(() => this.empty() && this.loaded() && !this.busy());

  protected time(date: string): string {
    return clock(new Date(date));
  }

  protected async confirm(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.ready()) return;
    const typed = String(new FormData(event.target as HTMLFormElement).get('proof') ?? '');
    await this.run(async () => {
      await this.slicer.confirmPrint(this.id(), await this.proof(typed));
      toast.success(`${this.title()} is printing`);
      await this.router.navigateByUrl('/printer');
    });
  }

  protected refuse(): Promise<void> {
    return this.run(() => this.slicer.refusePrint(this.id()));
  }

  private async proof(typed: string): Promise<Proof> {
    const way = this.way();
    if (way === 'passkey') return { passkey: await this.login.askPasskey() };
    return way === 'code' ? { code: typed } : { password: typed };
  }

  private async run(task: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    this.problem.set('');
    try {
      await task();
    } catch (error) {
      if (!wasCancelled(error)) this.problem.set(errorText(error));
      this.slicer.refresh();
    } finally {
      this.busy.set(false);
    }
  }
}
