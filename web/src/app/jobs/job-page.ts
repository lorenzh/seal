import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  type Signal,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideDownload } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { HlmToggleGroup, HlmToggleGroupItem } from '@spartan-ng/helm/toggle-group';
import { Seal, showError } from '../api/seal';
import {
  type Job,
  type JobSettings,
  PLATES,
  type Plate,
  type PlateObject,
  type ProfileList,
} from '../api/types';
import { Spinner } from '../mascot/spinner';
import { defaultProcess } from '../profiles/default-process';
import { usableNames } from '../profiles/usable';
import { sortSpools } from '../spools/sorting';
import { BackLink } from '../ui/back-link';
import { Clock } from '../ui/clock';
import { clock, duration, grams, modelTitle, shortName, temperatures } from '../ui/format';
import { RawData } from '../ui/raw-data';
import { RemoveButton } from '../ui/remove-button';
import { PartViewer } from '../viewer/part-viewer';
import type { Size } from '../viewer/scene';
import { JobChecks } from './job-checks';
import { describeSettings, pauseText, sameSettings, tidy } from './job-settings';
import { isPlain, objectsOf, plainObject, sameObjects } from './plate';
import { PlateEditor } from './plate-editor';
import { PrintDialog, type PrintDialogContext } from './print-dialog';
import { SettingsEditor } from './settings-editor';

/** One job: its preview, what it was sliced with, and the way to print it. Also a new model. */
@Component({
  selector: 'app-job-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Spinner,
    BackLink,
    HlmButton,
    HlmLabel,
    HlmNativeSelect,
    HlmNativeSelectOption,
    HlmToggleGroup,
    HlmToggleGroupItem,
    JobChecks,
    NgIcon,
    PartViewer,
    PlateEditor,
    RawData,
    RemoveButton,
    RouterLink,
    SettingsEditor,
  ],
  providers: [provideIcons({ lucideDownload })],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="pane-bar">
      <app-back-link to="/jobs" label="All jobs" />
      <h1 class="pane-title">{{ title() }}</h1>
      @if (done(); as job) {
        <a
          hlmBtn
          variant="outline"
          class="max-sm:size-11 max-sm:px-0"
          [href]="'/jobs/' + job.id + '/gcode'"
          aria-label="Download G-code"
        >
          <ng-icon name="lucideDownload" />
          <span class="max-sm:hidden">G-code</span>
        </a>
      }
    </div>

    @if (modelId(); as modelId) {
      <div class="flex min-h-0 flex-1 flex-col max-xl:overflow-y-auto xl:flex-row">
        @defer (on immediate) {
          <app-part-viewer
            class="min-h-[44dvh] flex-none xl:min-h-0 xl:flex-1"
            [modelId]="modelId"
            [objects]="objects()"
            [jobId]="rearranged() ? undefined : done()?.id"
            [color]="spool()?.color"
            [space]="printer()?.space"
            [pauses]="settings().pauses ?? []"
            (pausesChange)="setPauses($event)"
            [planned]="repaused()"
            [editable]="!job()?.setup"
            (measured)="sizes.set($event)"
          />
        } @placeholder {
          <div class="min-h-[44dvh] flex-none bg-linear-to-b from-haze to-background xl:flex-1"></div>
        }

        <div class="flex flex-col xl:w-76 xl:flex-none xl:overflow-y-auto xl:border-l">
          @if (failed(); as job) {
            <p role="alert" class="border-b px-4 py-3 text-destructive">{{ job.error }}</p>
          }
          <div class="grid gap-4 p-4">
            <div class="grid gap-1.5">
              <label hlmLabel for="spool">Spool</label>
              <hlm-native-select selectId="spool" [value]="spoolId()" (valueChange)="spoolId.set($event ?? '')">
                @if (!spool()) {
                  <option hlmNativeSelectOption value="">
                    {{ job() ? 'No spool with ' + short(job()!.request.filament) : 'Add a spool first' }}
                  </option>
                }
                @for (option of spoolOptions(); track option.id) {
                  <option
                    hlmNativeSelectOption
                    [value]="option.id"
                    [selected]="option.id === spoolId()"
                  >
                    {{ option.name }}, {{ weight(option.remainingGrams) }}
                  </option>
                }
              </hlm-native-select>
            </div>

            @if (!job()?.setup) {
            <app-plate-editor [(objects)]="objects" [sizes]="sizes()" />

            <div class="grid gap-1.5">
              @if (layerHeights(); as heights) {
                <span hlmLabel id="height">Layer height in mm</span>
                <div
                  hlmToggleGroup
                  type="single"
                  [nullable]="false"
                  [value]="process()"
                  (valueChange)="chosenProcess.set($any($event))"
                  aria-labelledby="height"
                  class="grid w-full grid-cols-[repeat(auto-fit,minmax(3.5rem,1fr))] switch-frame"
                >
                  @for (option of heights; track option.name) {
                    <button hlmToggleGroupItem class="switch-item px-0! tabular-nums" [value]="option.name">
                      {{ option.height }}
                    </button>
                  }
                </div>
              } @else {
                <label hlmLabel for="process">Process</label>
                <hlm-native-select selectId="process" [value]="process()" (valueChange)="chosenProcess.set($event ?? '')">
                  @for (name of processNames(); track name) {
                    <option hlmNativeSelectOption [value]="name" [selected]="name === process()">
                      {{ short(name) }}
                    </option>
                  }
                </hlm-native-select>
              }
            </div>

            <app-settings-editor [(value)]="settings" [process]="process()" [top]="top()" />

            @if (seal.printers().length > 1) {
              <div class="grid gap-1.5">
                <label hlmLabel for="printer">Printer</label>
                <hlm-native-select selectId="printer" [value]="printer()?.name" (valueChange)="changePrinter($event ?? '')">
                  @for (option of seal.printers(); track option.name) {
                    <option hlmNativeSelectOption [value]="option.name" [selected]="option.name === printer()?.name">
                      {{ option.name }}
                    </option>
                  }
                </hlm-native-select>
              </div>
            }

            <div class="grid gap-1.5">
              <label hlmLabel for="plate">Build plate</label>
              <hlm-native-select selectId="plate" [value]="plate()" (valueChange)="plate.set($any($event))">
                @for (option of plates; track option) {
                  <option hlmNativeSelectOption [value]="option" [selected]="option === plate()">
                    {{ option }}
                  </option>
                }
              </hlm-native-select>
            </div>
            } @else {
              <p class="text-muted-foreground">
                A calibration print. Its settings are part of the test.
                <a class="text-coral underline underline-offset-3" [routerLink]="['/profiles', 'filament', job()!.request.filament, 'calibration']">Back to the calibration</a>
              </p>
            }
          </div>

          @if (done(); as job) {
            @if (!changed()) {
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 px-4 pt-4 tabular-nums max-xl:order-first xl:border-t xl:pb-4 [&_dd]:text-right">
                <dt class="text-muted-foreground">Time</dt>
                <dd>{{ time(job.result.printSeconds) }}</dd>
                <dt class="text-muted-foreground">Filament</dt>
                <dd>
                  {{ weight(job.result.filamentGrams) }},
                  {{ (job.result.filamentMillimeters / 1000).toFixed(1) }} m
                </dd>
                <dt class="text-muted-foreground">Nozzle</dt>
                <dd>{{ degrees(job.result.nozzleTemperature) }}</dd>
                <dt class="text-muted-foreground">Bed</dt>
                <dd>{{ degrees(job.result.bedTemperature) }}</dd>
                @if (job.result.pauses; as pauses) {
                  <dt class="text-muted-foreground">Pauses</dt>
                  <dd>{{ pauseText(pauses) }}</dd>
                }
                @if (describe(job.request); as different) {
                  <dt class="text-muted-foreground">Only here</dt>
                  <dd class="min-w-0 wrap-anywhere">{{ different }}</dd>
                }
                <dt class="text-muted-foreground">Orca</dt>
                <dd>{{ job.result.orcaVersion }}</dd>
                <dt class="text-muted-foreground">Profile version</dt>
                <dd class="font-mono text-sm">{{ job.profileCommit.slice(0, 7) }}</dd>
              </dl>
            }
          }

          @if (done(); as job) {
            <app-job-checks class="contents" [job]="job.id" />
          }

          <app-raw-data class="px-4 pb-4" [value]="job()" />

          @if (job() && !waiting()) {
            <app-remove-button
              class="px-4 pb-4"
              label="Delete job"
              [title]="removal()"
              [run]="remove"
            />
          }

          <div class="sticky bottom-0 mt-auto grid gap-2 border-t bg-background p-3 lg:p-4">
            @for (request of requests(); track request.id) {
              <p class="text-center text-sm wrap-anywhere">
                {{ request.agent }} wants to print this on {{ request.printer }}
              </p>
              <a hlmBtn [routerLink]="['/prints', request.id]">Answer</a>
            }
            @if (waiting()) {
              <button hlmBtn disabled><app-spinner [color]="spool()?.color" />Slicing</button>
            } @else if (done() && !changed()) {
              <button
                hlmBtn
                [variant]="requests().length ? 'outline' : 'default'"
                [disabled]="!!blocked()"
                (click)="print()"
              >
                Print…
              </button>
              @if (blocked(); as reason) {
                <p class="text-center text-sm text-muted-foreground">{{ reason }}</p>
              }
            } @else {
              <button hlmBtn [disabled]="!choice() || busy()" (click)="slice()">
                {{ job() ? 'Slice again' : 'Slice' }}
              </button>
              @if (!spool()) {
                <p class="text-center text-sm text-muted-foreground">Choose a spool first</p>
              }
            }
          </div>
        </div>
      </div>
    } @else {
      <p class="m-auto p-4 text-muted-foreground">
        {{ seal.loaded() && !older.isLoading() ? 'This job does not exist.' : 'Loading' }}
      </p>
    }
  `,
})
export class JobPage {
  /** From the address: a job, or for a new one the models and their names, see `objectsOf`. */
  readonly id = input<string>();
  readonly model = input<string>();
  readonly name = input<string>();

  protected readonly seal = inject(Seal);
  private readonly clock = inject(Clock);
  private readonly dialogs = inject(HlmDialogService);
  private readonly router = inject(Router);

  protected readonly plates = PLATES;
  protected readonly short = shortName;
  protected readonly weight = grams;
  protected readonly time = duration;
  protected readonly degrees = temperatures;
  protected readonly describe = describeSettings;
  protected readonly pauseText = pauseText;
  protected readonly busy = signal(false);

  private readonly listed = computed(() => this.seal.jobs().find((job) => job.id === this.id()));
  /** The list ends after a hundred jobs. */
  protected readonly older = httpResource<Job>(() =>
    this.id() && this.seal.loaded() && !this.listed() ? `/api/jobs/${this.id()}` : undefined,
  );
  /** What agents ask for with this job. */
  protected readonly requests = computed(() =>
    this.seal.waitingPrints().filter(({ jobId }) => jobId === this.id()),
  );
  protected readonly job = computed(
    () => this.listed() ?? (this.older.hasValue() ? this.older.value() : undefined),
  );
  protected readonly done = computed(() => {
    const job = this.job();
    return job?.status === 'done' ? job : undefined;
  });
  protected readonly failed = computed(() => {
    const job = this.job();
    return job?.status === 'failed' ? job : undefined;
  });
  protected readonly waiting = computed(() =>
    ['queued', 'running'].includes(this.job()?.status ?? ''),
  );
  protected readonly modelId = computed(
    () => this.job()?.request.modelId ?? this.model()?.split(',')[0],
  );
  protected readonly title = computed(() => {
    const names = this.job()
      ? [this.job()?.modelName ?? '']
      : (this.name() ?? 'New job').split(',');
    return names.map(modelTitle).join(', ');
  });

  /** What the choices belong to. They start again for another job, not with every refresh. */
  private readonly subject = computed(() => this.job()?.id ?? this.model() ?? '');

  protected readonly printerName = this.choose(() => {
    const wanted = this.job()?.request.printer;
    const printers = this.seal.printers();
    return (printers.find((p) => p.profile === wanted) ?? (wanted ? undefined : printers[0]))?.name;
  });
  protected readonly printer = computed(() =>
    this.seal.printers().find((printer) => printer.name === this.printerName()),
  );

  protected readonly spoolOptions = computed(() => sortSpools(this.seal.spools(), 'name'));
  /** An empty spool is the last choice. */
  protected readonly spoolId = this.choose(() => {
    const spools = this.spoolOptions();
    const job = this.job();
    if (!job) return spools[0]?.id;
    const used = spools.find((spool) => spool.prints.some((print) => print.jobId === job.id));
    return (used ?? spools.find((spool) => spool.filamentProfile === job.request.filament))?.id;
  });
  protected readonly spool = computed(() =>
    this.seal.spools().find((spool) => spool.id === this.spoolId()),
  );

  private readonly processes = httpResource<ProfileList>(() => {
    const printer = this.printer()?.profile ?? this.job()?.request.printer;
    return printer ? { url: '/api/profiles/process', params: { printer } } : undefined;
  });
  protected readonly processNames = computed(() =>
    this.processes.hasValue() ? usableNames(this.processes.value()) : [],
  );
  protected readonly chosenProcess = this.choose(
    () => this.job()?.request.process ?? defaultProcess(this.processNames()),
  );
  /** Another printer can need another one. The job keeps its own, even when that is deleted by now. */
  protected readonly process = computed(() => {
    const [names, chosen, asked] = [this.processNames(), this.chosenProcess(), this.job()?.request];
    const isOwn = asked?.process === chosen && asked?.printer === this.printer()?.profile;
    if (!chosen || !names.length || isOwn || names.includes(chosen)) return chosen;
    return names.find((name) => shortName(name) === shortName(chosen)) ?? defaultProcess(names);
  });
  /** Orca's own profiles differ in their layer height. With others in between, names say more. */
  protected readonly layerHeights = computed(() => {
    const options = this.processNames().map((name) => ({
      name,
      height: /^(\d\.\d+)mm /.exec(name)?.[1],
    }));
    const distinct = new Set(options.map((option) => option.height)).size === options.length;
    const usable = options.length > 1 && options.length <= 5 && distinct;
    return usable && options.every((option) => option.height) ? options : undefined;
  });

  protected readonly plate = this.choose<Plate>(
    () => this.job()?.request.plate ?? this.printer()?.plate,
  );

  /** What the job was sliced with, or the new model. */
  private readonly given = computed<PlateObject[]>(() => {
    const job = this.job();
    if (!job) return objectsOf(this.model(), this.name());
    return job.request.objects ?? [plainObject(job.request.modelId, job.modelName)];
  });
  protected readonly objects = linkedSignal<
    { subject: string; given: PlateObject[] },
    PlateObject[]
  >({
    source: () => ({ subject: this.subject(), given: this.given() }),
    computation: (now, previous) =>
      previous?.source.subject === now.subject ? previous.value : now.given,
  });
  protected readonly sizes = linkedSignal<string, Size[]>({
    source: this.subject,
    computation: () => [],
  });
  protected readonly rearranged = computed(() => !sameObjects(this.objects(), this.given()));

  private readonly givenSettings = computed<JobSettings>(() => {
    const { settings, speed, pauses } = this.job()?.request ?? {};
    return tidy({ settings, speed, pauses });
  });
  protected readonly settings = linkedSignal<{ subject: string; given: JobSettings }, JobSettings>({
    source: () => ({ subject: this.subject(), given: this.givenSettings() }),
    computation: (now, previous) =>
      previous?.source.subject === now.subject ? previous.value : now.given,
  });
  /** Whether the pauses are others than in the G-code. */
  protected readonly repaused = computed(
    () =>
      !sameSettings({ pauses: this.settings().pauses }, { pauses: this.givenSettings().pauses }),
  );
  protected readonly top = computed(() => {
    const sizes = this.sizes();
    return sizes.length ? Math.max(...sizes.map(([, , height]) => height)) : undefined;
  });

  protected readonly choice = computed(() => {
    const [objects, printer, process] = [this.objects(), this.printer()?.profile, this.process()];
    const [filament, plate] = [this.spool()?.filamentProfile, this.plate()];
    if (!objects[0]?.modelId || !printer || !process || !filament || !plate) return undefined;
    const settings = { printer, process, filament, plate, ...tidy(this.settings()) };
    if (isPlain(objects)) return { modelId: objects[0].modelId, ...settings };
    return { objects: objects.map(({ name: _, ...object }) => object), ...settings };
  });
  protected readonly changed = computed(() => {
    const [job, choice] = [this.job(), this.choice()];
    // Another choice would slice the test without what makes it a test.
    if (!job || !choice || job.setup) return false;
    const { request } = job;
    if (this.rearranged() || !sameSettings(this.settings(), this.givenSettings())) return true;
    return (['printer', 'process', 'filament', 'plate'] as const).some(
      (key) => request[key] !== choice[key],
    );
  });

  /** Why this cannot print now. The server checks all of it again. */
  protected readonly blocked = computed(() => {
    const [job, printer, spool] = [this.done(), this.printer(), this.spool()];
    if (!job) return 'Not sliced yet';
    if (!printer) return 'No printer for this job';
    if (!spool) return `Add a spool with ${shortName(job.request.filament)} first`;
    if (job.request.filament !== spool.filamentProfile) {
      return `This print is for ${shortName(job.request.filament)}`;
    }
    if (job.request.plate !== printer.plate) return `The printer has the ${printer.plate}`;
    if (spool.remainingGrams < job.result.filamentGrams) return 'Not enough filament on this spool';
    if (!printer.online) return 'The printer is not reachable';
    const { ready, state, secondsLeft } = printer.status;
    if (state === 'printing') {
      if (!secondsLeft) return 'The printer is busy';
      const end = new Date(this.clock.now().getTime() + secondsLeft * 1000);
      return `The printer is busy until ${clock(end)}`;
    }
    return ready ? '' : 'The printer needs attention';
  });

  protected changePrinter(name: string): void {
    this.printerName.set(name);
    this.plate.set(this.printer()?.plate);
  }

  protected setPauses(pauses: number[]): void {
    this.settings.update((settings) => ({ ...settings, pauses }));
  }

  protected async slice(): Promise<void> {
    const choice = this.choice();
    if (!choice) return;
    this.busy.set(true);
    try {
      const job = await this.seal.slice(choice);
      await this.router.navigate(['/jobs', job.id], { replaceUrl: !this.job() });
    } catch (error) {
      showError(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected readonly removal = computed(() => {
    const more = this.job()?.setup
      ? ' Its calibration and photos go too. The value in the profile stays.'
      : '';
    return `Delete ${this.title()}, its G-code and the checks of its prints? This cannot be undone. The model stays in Files if it is there.${more}`;
  });

  protected readonly remove = async (): Promise<void> => {
    await this.seal.removeJob(this.job()?.id ?? '');
    await this.router.navigate(['/jobs']);
  };

  protected print(): void {
    const [job, printer, spool] = [this.done(), this.printer(), this.spool()];
    if (!job || !printer || !spool) return;
    this.dialogs.open<unknown, PrintDialogContext>(PrintDialog, {
      context: { job, printer: printer.name, plate: printer.plate, spool },
    });
  }

  /** A choice of the user that starts with a default, which may arrive later. */
  private choose<T extends string>(initial: () => T | undefined) {
    const source: Signal<{ subject: string; initial: T | undefined }> = computed(() => ({
      subject: this.subject(),
      initial: initial(),
    }));
    return linkedSignal<{ subject: string; initial: T | undefined }, T | undefined>({
      source,
      computation: (now, previous) =>
        previous?.value !== undefined && previous.source.subject === now.subject
          ? previous.value
          : now.initial,
    });
  }
}
