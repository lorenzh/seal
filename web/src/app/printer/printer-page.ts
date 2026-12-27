import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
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
    RouterLink,
  ],
  host: { class: 'scroll-area' },
  template: `
    @for (printer of printers(); track printer.name; let first = $first) {
      <section class="border-b">
        <div class="pane-bar">
          <h1 class="pane-title">{{ printer.name }}</h1>
          <span class="text-muted-foreground">{{ printer.state }}</span>
        </div>
        @if (printer.status; as status) {
          @if (status.errorCode) {
            <p role="alert" class="border-b px-4 py-3 text-destructive">
              The printer reports error {{ status.errorCode }}. Look at its display.
            </p>
          }
          @if (printer.active) {
            <div class="grid gap-2.5 border-b p-4">
              <p class="flex justify-between gap-3">
                <span class="truncate font-medium">{{ printer.file }}</span>
                <span class="tabular-nums">{{ status.progressPercent }} %</span>
              </p>
              <hlm-progress [value]="status.progressPercent" aria-label="Progress of the print">
                <hlm-progress-indicator />
              </hlm-progress>
              <p class="flex justify-between text-muted-foreground tabular-nums">
                <span>{{ printer.left }} left</span>
                <span>Done at {{ printer.end }}</span>
              </p>
            </div>
          }
          <dl class="grid grid-cols-2 lg:grid-cols-3 [&_dd]:text-xl [&_dd]:font-medium [&_dd]:tabular-nums [&_dt]:text-sm [&_dt]:text-muted-foreground">
            <div class="border-r px-4 py-3">
              <dt>Nozzle</dt>
              <dd>{{ heat(status.nozzle) }}</dd>
            </div>
            <div class="px-4 py-3 lg:border-r">
              <dt>Bed</dt>
              <dd>{{ heat(status.bed) }}</dd>
            </div>
            @if (printer.active) {
              <div class="border-t px-4 py-3 max-lg:col-span-2 lg:border-t-0">
                <dt>Layer</dt>
                <dd>{{ status.layer }} of {{ status.totalLayers }}</dd>
              </div>
            }
          </dl>
        } @else {
          <p class="p-4 text-muted-foreground">Not reachable. Is it switched on?</p>
        }
        <div class="grid gap-1.5 border-t p-4 sm:grid-cols-[minmax(0,22rem)]">
          <label hlmLabel [for]="'plate-' + $index">Build plate on the printer</label>
          <hlm-native-select [selectId]="'plate-' + $index" [value]="printer.plate" (valueChange)="changePlate(printer.name, $any($event))">
            @for (plate of plates; track plate) {
              <option hlmNativeSelectOption [value]="plate" [selected]="plate === printer.plate">{{ plate }}</option>
            }
          </hlm-native-select>
        </div>
      </section>
    } @empty {
      <p class="p-8 text-center text-muted-foreground">List your printer in data/printers.json.</p>
    }

    @if (ready().length) {
      <section class="p-2">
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
