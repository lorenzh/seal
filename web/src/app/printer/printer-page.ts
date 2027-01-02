import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideVideo } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { HlmProgress, HlmProgressIndicator } from '@spartan-ng/helm/progress';
import { Seal, showError } from '../api/seal';
import { type Heated, PLATES, type Plate, type PrintControl, type Printer } from '../api/types';
import { type Question, QuestionForm } from '../settings/question-form';
import { Clock } from '../ui/clock';
import { clock, duration, modelTitle } from '../ui/format';
import { printer3d } from '../ui/printer-icon';
import { RawData } from '../ui/raw-data';
import { CameraView } from './camera-view';
import { GuardChoice } from './guard-choice';
import { LastCheck } from './last-check';
import { goesOn, problemOf, STATES } from './states';

@Component({
  selector: 'app-printer-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CameraView,
    GuardChoice,
    HlmButton,
    HlmLabel,
    HlmNativeSelect,
    HlmNativeSelectOption,
    HlmProgress,
    HlmProgressIndicator,
    NgIcon,
    NgTemplateOutlet,
    LastCheck,
    QuestionForm,
    RawData,
    RouterLink,
  ],
  providers: [provideIcons({ lucideVideo, printer3d })],
  host: { class: 'scroll-area bg-muted' },
  // Every printer is a sheet of its own, like the panes of the app.
  template: `
    <h1 class="sr-only">Printers</h1>
    <ng-template #setup let-name>
      <a
        hlmBtn
        variant="ghost"
        class="-mr-3 min-h-11 flex-none text-coral lg:min-h-9"
        [attr.aria-label]="'Settings of ' + name"
        [routerLink]="['/settings/printers', name, 'edit']"
        >Settings</a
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
              [class]="printer.active ? 'text-coral' : 'text-muted-foreground'"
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
                [class]="printer.watched ? 'bg-secondary text-coral' : 'text-muted-foreground'"
                [attr.aria-label]="'Camera of ' + printer.name"
                [attr.aria-pressed]="printer.watched"
                [title]="printer.watched ? 'Hide camera' : 'Show camera'"
                (click)="watch(printer.view, !printer.watched)"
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
              <span class="font-medium text-coral">Answer</span>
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
              <span class="font-medium text-coral">Answer</span>
            </a>
          }
          @if (printer.heating; as heating) {
            <div class="mx-4 mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-muted p-4">
              <div class="min-w-0 flex-1 basis-44">
                <h3 class="font-medium wrap-anywhere">Seal heats the {{ heating.what }}</h3>
                <p class="text-muted-foreground wrap-anywhere">{{ heating.until }}</p>
              </div>
              <button hlmBtn variant="outline" class="h-auto min-h-11 max-w-full whitespace-normal lg:min-h-9" [disabled]="!!busy()" (click)="turnHeatOff(printer.name)">
                {{ busy() === printer.name ? 'Turning off' : 'Turn off' }}
              </button>
            </div>
          }
          @if (printer.status; as status) {
            @if (printer.problem) {
              <p role="alert" class="px-4 pb-3 text-destructive wrap-anywhere">
                The printer reports: {{ printer.problem }}. Look at its display.
              </p>
            }
            @if (printer.guard?.paused; as paused) {
              <div role="alert" class="mx-4 mb-4 grid grid-cols-[minmax(0,1fr)] gap-1 rounded-xl bg-muted p-4">
                <h3 class="font-medium text-destructive wrap-anywhere">{{ paused.by }} paused this print</h3>
                <p class="wrap-anywhere">{{ paused.reason }}</p>
                <p class="text-muted-foreground">
                  Look at the printer. Seal stops the print at {{ time(paused.stopsAt) }} if you do not
                  resume it or leave it paused.
                </p>
              </div>
            }
            @if (printer.watched) {
              <app-camera-view
                class="mx-auto mb-4 max-w-[calc(50dvh*16/9)]"
                [printer]="printer.name"
                [cameras]="status.cameras"
              />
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
                @if (asking()?.printer === printer.name) {
                  <app-question-form [question]="asking()!.question" (closed)="asking.set(undefined)" />
                } @else if (printer.goesOn) {
                  <p class="text-muted-foreground">It goes on as soon as the nozzle is hot.</p>
                } @else {
                  <div class="flex flex-wrap gap-2 pt-1">
                    @if (status.state === 'paused') {
                      <button hlmBtn [disabled]="!!busy()" (click)="control(printer.name, 'resume', status.file)">
                        {{ busy() === printer.name ? 'Resuming' : 'Resume' }}
                      </button>
                    } @else {
                      <button hlmBtn variant="outline" [disabled]="!!busy()" (click)="askToPause(printer.name, status.file)">
                        Pause…
                      </button>
                    }
                    <button hlmBtn variant="outline" [disabled]="!!busy()" (click)="askToStop(printer.name, status.file)">
                      Stop…
                    </button>
                    @if (printer.guard?.paused) {
                      <button hlmBtn variant="ghost" class="h-auto min-h-11 max-w-full whitespace-normal lg:min-h-9" [disabled]="!!busy()" (click)="guard(printer.name, false, status.file)">
                        Leave it paused
                      </button>
                    }
                  </div>
                }
                @if (!printer.guard?.paused) {
                  <app-guard-choice
                    [on]="printer.guarded"
                    [disabled]="!!busy()"
                    (onChange)="guard(printer.name, $event, status.file)"
                  />
                }
                @if (checks() && status.camera) {
                  <app-last-check [printer]="printer.name" [file]="status.file" />
                }
              </div>
            }
            <dl
              class="flex flex-wrap gap-x-6 gap-y-2 border-t px-4 py-3 [&_dd]:font-medium [&_dd]:tabular-nums [&_dt]:text-sm [&_dt]:text-muted-foreground"
            >
              @for (heater of [{ name: 'Nozzle', heat: status.nozzle }, { name: 'Bed', heat: status.bed }]; track heater.name) {
                <div>
                  <dt>{{ heater.name }}</dt>
                  <dd>
                    {{ degrees(heater.heat.temperature) }}
                    <span class="block text-sm font-normal text-muted-foreground">
                      {{ heater.heat.target ? 'Target ' + degrees(heater.heat.target) : 'Off' }}
                    </span>
                  </dd>
                </div>
              }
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
                <ng-container [ngTemplateOutlet]="setup" [ngTemplateOutletContext]="{ $implicit: printer.name }" />
              </div>
              <hlm-native-select [selectId]="'plate-' + $index" [value]="printer.plate" (valueChange)="changePlate(printer.name, $any($event))">
                @for (plate of plates; track plate) {
                  <option hlmNativeSelectOption [value]="plate" [selected]="plate === printer.plate">{{ plate }}</option>
                }
              </hlm-native-select>
            </div>
            <app-raw-data class="border-t px-4 py-3" [value]="status" />
          } @else {
            <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 pb-3">
              <p class="min-w-0 flex-1 basis-40 text-muted-foreground wrap-anywhere">{{ printer.problem }}</p>
              <ng-container [ngTemplateOutlet]="setup" [ngTemplateOutletContext]="{ $implicit: printer.name }" />
            </div>
          }
        </section>
      } @empty {
        <div class="grid justify-items-center gap-4 rounded-2xl bg-background p-8 text-center text-muted-foreground">
          <p>{{ known() ? 'Add your printer to print from here.' : 'Loading' }}</p>
          @if (known()) {
            <a hlmBtn class="h-auto min-h-11 max-w-full whitespace-normal lg:min-h-9" routerLink="/settings/printers/new">
              Add printer
            </a>
          }
        </div>
      }
    </div>
  `,
})
export class PrinterPage {
  private readonly seal = inject(Seal);
  private readonly clock = inject(Clock);
  protected readonly plates = PLATES;
  protected readonly known = this.seal.printers.known;
  /**
   * Cameras that were turned on or off. All are off at first, because pictures take a lot of data. After
   * an emergency pause they are on, whatever was chosen before.
   */
  private readonly watched = signal<Record<string, boolean>>({});
  /** Whether Seal looks at the prints. */
  protected readonly checks = computed(() => !!this.seal.settings()?.monitoring.on);

  /** The printer that a command is on its way to. */
  protected readonly busy = signal('');
  protected readonly asking = signal<{ printer: string; question: Question } | undefined>(
    undefined,
  );

  /**
   * What was chosen and is on its way, until the server answers with what it has. Without this, a choice that
   * failed would stay on the page.
   */
  private readonly guarding = linkedSignal<unknown, Record<string, boolean>>({
    source: this.seal.guards,
    computation: () => ({}),
  });
  private readonly plating = linkedSignal<unknown, Record<string, Plate>>({
    source: this.seal.printers,
    computation: () => ({}),
  });

  protected readonly printers = computed(() =>
    this.seal.printers().map((printer) => this.describe(printer)),
  );

  protected degrees(temperature: number): string {
    return `${Math.round(temperature)} °C`;
  }

  protected time(date: string): string {
    return clock(new Date(date));
  }

  protected watch(view: string, on: boolean): void {
    this.watched.update((watched) => ({ ...watched, [view]: on }));
  }

  protected control(printer: string, action: PrintControl, file: string): Promise<void> {
    return this.command(printer, () => this.seal.controlPrint(printer, action, file));
  }

  protected async guard(printer: string, on: boolean, file: string): Promise<void> {
    const done = `Emergency pause is ${on ? 'on' : 'off'}`;
    this.guarding.set({ [printer]: on });
    await this.command(
      printer,
      async () => {
        try {
          await this.seal.guardPrint(printer, on, file);
        } catch (error) {
          this.guarding.set({});
          throw error;
        }
      },
      done,
    );
  }

  protected turnHeatOff(printer: string): Promise<void> {
    return this.command(printer, () => this.seal.turnHeatOff(printer), 'The heat is off');
  }

  private async command(
    printer: string,
    run: () => Promise<unknown>,
    done?: string,
  ): Promise<void> {
    this.busy.set(printer);
    try {
      await run();
      if (done) toast.success(done, { id: 'saved' });
    } catch (error) {
      showError(error);
      this.seal.refresh();
    } finally {
      this.busy.set('');
    }
  }

  /** One tap by accident must not do anything to a print. */
  protected askToPause(printer: string, file: string): void {
    this.asking.set({
      printer,
      question: {
        title: `Pause ${modelTitle(file)}? You can resume it here.`,
        button: 'Pause the print',
        run: () => this.seal.controlPrint(printer, 'pause', file),
      },
    });
  }

  protected askToStop(printer: string, file: string): void {
    this.asking.set({
      printer,
      question: {
        title: `Stop ${modelTitle(file)}? It cannot go on after that. The spool was charged for the whole print, so correct its weight.`,
        button: 'Stop the print',
        run: () => this.seal.controlPrint(printer, 'stop', file),
      },
    });
  }

  protected async changePlate(printer: string, plate: Plate): Promise<void> {
    this.plating.update((plates) => ({ ...plates, [printer]: plate }));
    if (await this.seal.save(() => this.seal.changePlate(printer, plate))) return;
    this.plating.update(({ [printer]: _, ...others }) => others);
    this.seal.refresh();
  }

  /** What Seal heats there. A print has its own temperatures. */
  private heatingOf(name: string) {
    const heated = this.seal.heaters().filter(({ printer }) => printer === name);
    if (!heated.length) return undefined;
    const what = heated.map(({ heater, target }) => `${heater} to ${target} °C`).join(' and the ');
    // Someone may have heated the bed later than the nozzle.
    const together = new Set(heated.map(({ offAt }) => offAt)).size === 1;
    const until = together
      ? this.endOfHeat('It', heated[0])
      : heated.map((one) => this.endOfHeat(`The ${one.heater}`, one)).join(' ');
    return { what, until };
  }

  private endOfHeat(what: string, { offAt }: Heated): string {
    const left = Date.parse(offAt) - this.clock.now().getTime();
    if (left <= 0) return `${what} should be off by now. Seal keeps trying.`;
    // Rounded down, because the clock of the page can be a minute behind.
    const minutes = Math.max(1, Math.floor(left / 60_000));
    return `${what} turns off at ${clock(new Date(offAt))}, in ${minutes} min.`;
  }

  private describe(printer: Printer) {
    const { name } = printer;
    const plate = this.plating()[name] ?? printer.plate;
    const requests = this.seal.waitingPrints().filter((asked) => asked.printer === name);
    const controls = this.seal.waitingControls().filter((asked) => asked.printer === name);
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
        view: name,
        guard: undefined,
        guarded: false,
        heating: this.heatingOf(name),
      };
    }
    const { status } = printer;
    const guard = this.seal
      .guards()
      .find((guarded) => guarded.printer === name && guarded.file === status.file);
    const works = status.state === 'printing' || status.state === 'paused';
    const heating = works ? undefined : this.heatingOf(name);
    // A printer that Seal heats does not go on with a print.
    const heatsUp = !heating && goesOn(status);
    const view = guard?.paused ? `${name} ${guard.paused.at}` : name;
    return {
      name,
      plate,
      requests,
      controls,
      status,
      problem: problemOf(status),
      state: heatsUp ? 'Heating up' : STATES[status.state],
      goesOn: heatsUp,
      heating,
      view,
      guard,
      guarded: this.guarding()[name] ?? !!guard?.forAgents,
      watched: status.camera && (this.watched()[view] ?? !!guard?.paused),
      active: works || heatsUp,
      file: modelTitle(status.file),
      left: duration(status.secondsLeft),
      end: clock(new Date(this.clock.now().getTime() + status.secondsLeft * 1000)),
    };
  }
}
