import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePrinter } from '@ng-icons/lucide';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { HlmProgress, HlmProgressIndicator } from '@spartan-ng/helm/progress';
import { Slicer, showError } from '../api/slicer';
import { PLATES, type Plate, type Printer } from '../api/types';
import { Daylight } from '../sky/daylight';
import { clock, duration, grams, modelTitle, shortName } from '../ui/format';

const STATES = {
  idle: 'Ready',
  printing: 'Printing',
  finished: 'Finished',
  failed: 'Failed',
  stopped: 'Stopped',
  paused: 'Paused',
  unknown: 'Unknown state',
};

@Component({
  selector: 'app-printer-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    HlmLabel,
    HlmNativeSelect,
    HlmNativeSelectOption,
    HlmProgress,
    HlmProgressIndicator,
    NgIcon,
    RouterLink,
  ],
  providers: [provideIcons({ lucidePrinter })],
  host: { class: 'scroll-area bg-muted' },
  // Every printer is a sheet of its own on the sky, like the panes of the app.
  template: `
    <h1 class="sr-only">Printers</h1>
    <div class="grid grid-cols-[repeat(auto-fit,minmax(min(21rem,100%),1fr))] items-start gap-3 pb-3 lg:gap-2">
      @for (printer of printers(); track printer.name) {
        <section
          class="min-w-0 overflow-hidden rounded-2xl bg-background"
          [attr.aria-labelledby]="'printer-' + $index"
        >
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-4 pb-3">
            <ng-icon
              name="lucidePrinter"
              class="text-2xl"
              [class]="printer.active ? 'text-blue' : 'text-muted-foreground'"
              aria-hidden="true"
            />
            <h2
              class="min-w-0 flex-1 basis-32 text-lg tracking-tight wrap-anywhere"
              [class.text-muted-foreground]="!printer.status"
              [id]="'printer-' + $index"
            >
              {{ printer.name }}
            </h2>
            <span
              class="rounded-full border px-2.5 py-0.5 text-sm"
              [class]="
                printer.active
                  ? 'border-transparent bg-secondary font-medium'
                  : printer.status
                    ? 'border-line-strong'
                    : 'border-dashed border-line-strong text-muted-foreground'
              "
              >{{ printer.state }}</span
            >
          </div>
          @if (printer.status; as status) {
            @if (status.errorCode) {
              <p role="alert" class="px-4 pb-3 text-destructive">
                The printer reports error {{ status.errorCode }}. Look at its display.
              </p>
            }
            @if (printer.active) {
              <div class="grid grid-cols-[minmax(0,1fr)] gap-2.5 px-4 pb-4">
                <p class="flex justify-between gap-3">
                  <span class="truncate font-medium">{{ printer.file }}</span>
                  <span class="whitespace-nowrap tabular-nums">{{ status.progressPercent }} %</span>
                </p>
                <hlm-progress [value]="status.progressPercent" aria-label="Progress of the print">
                  <hlm-progress-indicator />
                </hlm-progress>
                <p class="flex flex-wrap justify-between gap-x-3 text-muted-foreground tabular-nums">
                  <span>{{ printer.left }} left</span>
                  <span>Done at {{ printer.end }}</span>
                </p>
              </div>
            }
            <dl
              class="flex flex-wrap gap-x-6 gap-y-2 border-t px-4 py-3 [&_dd]:font-medium [&_dd]:tabular-nums [&_dt]:text-sm [&_dt]:text-muted-foreground"
            >
              <div>
                <dt>Nozzle</dt>
                <dd>{{ heat(status.nozzle) }}</dd>
              </div>
              <div>
                <dt>Bed</dt>
                <dd>{{ heat(status.bed) }}</dd>
              </div>
              @if (printer.active) {
                <div>
                  <dt>Layer</dt>
                  <dd>{{ status.layer }} of {{ status.totalLayers }}</dd>
                </div>
              }
            </dl>
            <div class="grid gap-1.5 border-t px-4 pt-3 pb-4">
              <label hlmLabel [for]="'plate-' + $index">Build plate on the printer</label>
              <hlm-native-select [selectId]="'plate-' + $index" [value]="printer.plate" (valueChange)="changePlate(printer.name, $any($event))">
                @for (plate of plates; track plate) {
                  <option hlmNativeSelectOption [value]="plate" [selected]="plate === printer.plate">{{ plate }}</option>
                }
              </hlm-native-select>
            </div>
          } @else {
            <p class="px-4 pb-4 text-muted-foreground">Is it switched on?</p>
          }
        </section>
      } @empty {
        <p class="rounded-2xl bg-background p-8 text-center text-muted-foreground">
          List your printer in data/printers.json.
        </p>
      }
    </div>

    @if (ready().length) {
      <section class="rounded-2xl bg-background p-2">
        <h2 class="px-3 pt-3 pb-1 text-muted-foreground">Ready to print</h2>
        @for (job of ready(); track job.id) {
          <a class="row grid-cols-[1fr_auto]!" [routerLink]="['/jobs', job.id]">
            <span class="truncate font-medium">{{ job.title }}</span>
            <span class="tabular-nums">{{ job.time }}</span>
            <span class="col-span-2 truncate text-sm text-muted-foreground">{{ job.detail }}</span>
          </a>
        }
      </section>
    }
  `,
})
export class PrinterPage {
  private readonly slicer = inject(Slicer);
  private readonly daylight = inject(Daylight);
  protected readonly plates = PLATES;

  protected readonly printers = computed(() =>
    this.slicer.printers().map((printer) => this.describe(printer)),
  );

  protected readonly ready = computed(() => {
    const printed = new Set(
      this.slicer.spools().flatMap((spool) => spool.prints.map((print) => print.jobId)),
    );
    return this.slicer.jobs().flatMap((job) =>
      job.status === 'done' && !printed.has(job.id)
        ? [
            {
              id: job.id,
              title: modelTitle(job.modelName),
              time: duration(job.result.printSeconds),
              detail: `${shortName(job.request.filament)}, ${grams(job.result.filamentGrams)}`,
            },
          ]
        : [],
    );
  });

  protected heat({ temperature, target }: { temperature: number; target: number }): string {
    const now = Math.round(temperature);
    return target && Math.abs(target - temperature) > 3 ? `${now} of ${target} °C` : `${now} °C`;
  }

  protected async changePlate(printer: string, plate: Plate): Promise<void> {
    try {
      await this.slicer.changePlate(printer, plate);
    } catch (error) {
      showError(error);
      this.slicer.refresh();
    }
  }

  private describe(printer: Printer) {
    const { name, plate } = printer;
    if (!printer.online) {
      return { name, plate, state: 'Not reachable', status: undefined, active: false };
    }
    const { status } = printer;
    return {
      name,
      plate,
      status,
      state: STATES[status.state],
      active: status.state === 'printing' || status.state === 'paused',
      file: modelTitle(status.file),
      left: duration(status.secondsLeft),
      end: clock(new Date(this.daylight.now().getTime() + status.secondsLeft * 1000)),
    };
  }
}
