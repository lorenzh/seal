import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideVideo } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { HlmProgress, HlmProgressIndicator } from '@spartan-ng/helm/progress';
import { type Question, QuestionForm } from '../account/question-form';
import { Slicer, showError } from '../api/slicer';
import { PLATES, type Plate, type PrintControl, type Printer } from '../api/types';
import { Daylight } from '../sky/daylight';
import { clock, duration, modelTitle } from '../ui/format';
import { printer3d } from '../ui/printer-icon';
import { PrinterCamera } from './printer-camera';
import { goesOn, problemOf, STATES } from './states';

@Component({
  selector: 'app-printer-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    HlmButton,
    HlmLabel,
    HlmNativeSelect,
    HlmNativeSelectOption,
    HlmProgress,
    HlmProgressIndicator,
    NgIcon,
    NgTemplateOutlet,
    PrinterCamera,
    QuestionForm,
    RouterLink,
  ],
  providers: [provideIcons({ lucideVideo, printer3d })],
  host: { class: 'scroll-area bg-muted' },
  // Every printer is a sheet of its own on the sky, like the panes of the app.
  template: `
    <h1 class="sr-only">Printers</h1>
    <ng-template #edit let-name>
      <a
        hlmBtn
        variant="ghost"
        class="-mr-3 min-h-11 flex-none text-blue lg:min-h-9"
        [attr.aria-label]="'Edit printer ' + name"
        [routerLink]="['/printer', name, 'edit']"
        >Edit printer</a
      >
    </ng-template>
    <div class="grid grid-cols-[repeat(auto-fit,minmax(min(21rem,100%),1fr))] items-start gap-3 lg:gap-2">
      @for (printer of printers(); track printer.name) {
        <section
          class="min-w-0 overflow-hidden rounded-2xl bg-background"
          [attr.aria-labelledby]="'printer-' + $index"
        >
          <div class="flex min-h-15 flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3 pb-2">
            <ng-icon
              name="printer3d"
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
            @if (printer.status?.camera) {
              <button
                hlmBtn
                variant="ghost"
                size="icon"
                class="-my-0.5 -mr-2 flex-none text-xl"
                [class]="printer.watched ? 'bg-secondary text-blue' : 'text-muted-foreground'"
                [attr.aria-label]="'Camera of ' + printer.name"
                [attr.aria-pressed]="printer.watched"
                [title]="printer.watched ? 'Hide camera' : 'Show camera'"
                (click)="watch(printer.name)"
              >
                <ng-icon name="lucideVideo" aria-hidden="true" />
              </button>
            }
          </div>
          @for (request of printer.requests; track request.id) {
            <a
              [routerLink]="['/prints', request.id]"
              class="flex min-h-11 flex-wrap items-center gap-x-3 border-t bg-muted px-4 py-2 outline-none focus-visible:ring-3 focus-visible:ring-inset"
            >
              <span class="min-w-0 flex-1 basis-40 wrap-anywhere">
                {{ request.agent }} wants to print here
              </span>
              <span class="font-medium text-blue">Answer</span>
            </a>
          }
          @for (request of printer.controls; track request.id) {
            <a
              [routerLink]="['/controls', request.id]"
              class="mb-3 flex min-h-11 flex-wrap items-center gap-x-3 border-t bg-muted px-4 py-2 outline-none focus-visible:ring-3 focus-visible:ring-inset"
            >
              <span class="min-w-0 flex-1 basis-40 wrap-anywhere">
                {{ request.agent }} asks: {{ request.title }}
              </span>
              <span class="font-medium text-blue">Answer</span>
            </a>
          }
          @if (printer.status; as status) {
            @if (printer.problem) {
              <p role="alert" class="px-4 pb-3 text-destructive wrap-anywhere">
                The printer reports: {{ printer.problem }}. Look at its display.
              </p>
            }
            @if (printer.watched) {
              <app-printer-camera class="mb-4" [printer]="printer.name" />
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
                @if (status.secondsLeft) {
                  <p class="flex flex-wrap justify-between gap-x-3 text-muted-foreground tabular-nums">
                    <span>{{ printer.left }} left</span>
                    <span>Done at {{ printer.end }}</span>
                  </p>
                }
                @if (stopping()?.printer === printer.name) {
                  <app-question-form [question]="stopping()!.question" (closed)="stopping.set(undefined)" />
                } @else if (printer.goesOn) {
                  <p class="text-muted-foreground">It goes on as soon as the nozzle is hot.</p>
                } @else {
                  <div class="flex flex-wrap gap-2 pt-1">
                    @if (status.state === 'paused') {
                      <button hlmBtn [disabled]="!!busy()" (click)="control(printer.name, 'resume', status.file)">
                        {{ busy() === printer.name ? 'Resuming' : 'Resume' }}
                      </button>
                    } @else {
                      <button hlmBtn variant="outline" [disabled]="!!busy()" (click)="control(printer.name, 'pause', status.file)">
                        {{ busy() === printer.name ? 'Pausing' : 'Pause' }}
                      </button>
                    }
                    <button hlmBtn variant="outline" [disabled]="!!busy()" (click)="askToStop(printer.name, status.file)">
                      Stop…
                    </button>
                  </div>
                }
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
              @if (printer.active && status.totalLayers) {
                <div>
                  <dt>Layer</dt>
                  <dd>{{ status.layer }} of {{ status.totalLayers }}</dd>
                </div>
              }
            </dl>
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5 border-t px-4 pt-3 pb-4">
              <div class="flex flex-wrap items-center justify-between gap-x-3">
                <label hlmLabel [for]="'plate-' + $index">Build plate on the printer</label>
                <ng-container [ngTemplateOutlet]="edit" [ngTemplateOutletContext]="{ $implicit: printer.name }" />
              </div>
              <hlm-native-select [selectId]="'plate-' + $index" [value]="printer.plate" (valueChange)="changePlate(printer.name, $any($event))">
                @for (plate of plates; track plate) {
                  <option hlmNativeSelectOption [value]="plate" [selected]="plate === printer.plate">{{ plate }}</option>
                }
              </hlm-native-select>
            </div>
          } @else {
            <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 pb-3">
              <p class="min-w-0 flex-1 basis-40 text-muted-foreground wrap-anywhere">{{ printer.problem }}</p>
              <ng-container [ngTemplateOutlet]="edit" [ngTemplateOutletContext]="{ $implicit: printer.name }" />
            </div>
          }
        </section>
      } @empty {
        <p class="rounded-2xl bg-background p-8 text-center text-muted-foreground">
          {{ known() ? 'Add your printer to print from here.' : 'Loading' }}
        </p>
      }
    </div>
    <div class="flex justify-center py-4">
      <a hlmBtn variant="outline" class="h-auto min-h-11 max-w-full whitespace-normal lg:min-h-9" routerLink="/printer/new">
        Add printer
      </a>
    </div>
  `,
})
export class PrinterPage {
  private readonly slicer = inject(Slicer);
  private readonly daylight = inject(Daylight);
  protected readonly plates = PLATES;
  protected readonly known = this.slicer.printers.known;
  /** Printers whose camera is on. None at first, because pictures take a lot of data. */
  private readonly watched = signal<ReadonlySet<string>>(new Set());

  /** The printer that a command is on its way to. */
  protected readonly busy = signal('');
  protected readonly stopping = signal<{ printer: string; question: Question } | undefined>(
    undefined,
  );

  protected readonly printers = computed(() =>
    this.slicer.printers().map((printer) => this.describe(printer)),
  );

  protected heat({ temperature, target }: { temperature: number; target: number }): string {
    const now = Math.round(temperature);
    return target && Math.abs(target - temperature) > 3 ? `${now} of ${target} °C` : `${now} °C`;
  }

  protected watch(printer: string): void {
    const watched = new Set(this.watched());
    if (!watched.delete(printer)) watched.add(printer);
    this.watched.set(watched);
  }

  protected async control(printer: string, action: PrintControl, file: string): Promise<void> {
    this.busy.set(printer);
    try {
      await this.slicer.controlPrint(printer, action, file);
    } catch (error) {
      showError(error);
      this.slicer.refresh();
    } finally {
      this.busy.set('');
    }
  }

  protected askToStop(printer: string, file: string): void {
    this.stopping.set({
      printer,
      question: {
        title: `Stop ${modelTitle(file)}? It cannot go on after that. The spool was charged for the whole print, so correct its weight.`,
        button: 'Stop the print',
        run: () => this.slicer.controlPrint(printer, 'stop', file),
      },
    });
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
    const requests = this.slicer.waitingPrints().filter((asked) => asked.printer === name);
    const controls = this.slicer.waitingControls().filter((asked) => asked.printer === name);
    if (!printer.online) {
      return {
        name,
        plate,
        requests,
        controls,
        state: 'Not reachable',
        // The server says why, but the first question is always the same.
        problem: `Is it switched on? ${printer.problem}`,
        status: undefined,
        active: false,
        goesOn: false,
        watched: false,
      };
    }
    const { status } = printer;
    return {
      name,
      plate,
      requests,
      controls,
      status,
      problem: problemOf(status),
      state: goesOn(status) ? 'Heating up' : STATES[status.state],
      goesOn: goesOn(status),
      watched: status.camera && this.watched().has(name),
      active: status.state === 'printing' || status.state === 'paused' || goesOn(status),
      file: modelTitle(status.file),
      left: duration(status.secondsLeft),
      end: clock(new Date(this.daylight.now().getTime() + status.secondsLeft * 1000)),
    };
  }
}
