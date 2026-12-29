import { httpResource } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  Injector,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideChevronDown } from '@ng-icons/lucide';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { Slicer } from '../api/slicer';
import {
  CALIBRATION_TESTS,
  type Calibration,
  type CalibrationTest,
  type ProfileList,
} from '../api/types';
import { defaultProcess } from '../profiles/default-process';
import { BackLink } from '../ui/back-link';
import { day, shortName } from '../ui/format';
import { CalibrationStep } from './calibration-step';
import { valueText } from './reading';

const REFRESH_MS = 4_000;
const STEPS: Record<CalibrationTest, { name: string; about: string }> = {
  temperature: {
    name: 'Temperature',
    about:
      'A tower that gets cooler from block to block. It shows where this filament prints cleanest.',
  },
  pressure_advance: {
    name: 'Pressure advance',
    about:
      'A hollow tower with corners. It shows how early the printer has to ease off before a corner.',
  },
  flow: {
    name: 'Flow',
    about:
      'Eleven small pads with a little more plastic each. It shows how much closes the surface.',
  },
};

/** Leads through the test prints for one filament profile. */
@Component({
  selector: 'app-calibration-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLink, CalibrationStep, HlmLabel, HlmNativeSelect, HlmNativeSelectOption, NgIcon],
  providers: [provideIcons({ lucideCheck, lucideChevronDown })],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="pane-bar">
      <app-back-link [to]="['/profiles', 'filament', name()]" label="Back to the profile" />
      <h1 class="pane-title">Calibrate {{ short(name()) }}</h1>
    </div>
    @if (slicer.printers().length > 1) {
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2.5">
        <label hlmLabel for="calibrate-on">Test on</label>
        <hlm-native-select
          class="min-w-0 flex-1 basis-40"
          selectId="calibrate-on"
          [value]="printer()?.name"
          (valueChange)="printerName.set($event ?? undefined)"
        >
          @for (option of slicer.printers(); track option.name) {
            <option hlmNativeSelectOption [value]="option.name" [selected]="option.name === printer()?.name">
              {{ option.name }}
            </option>
          }
        </hlm-native-select>
      </div>
    }
    @if (calibrations.hasValue()) {
      <ol class="scroll-area">
        @for (step of steps(); track step.test) {
          <li class="border-b">
            <h2 #heading>
              <button
                type="button"
                class="grid min-h-16 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-inset"
                [attr.aria-expanded]="open() === step.test"
                (click)="toggle(step.test, heading)"
              >
                <span
                  class="grid size-7 place-items-center rounded-full border border-line-strong text-sm tabular-nums"
                  [class]="step.done ? 'border-blue! bg-blue text-background' : ''"
                >
                  @if (step.done) {
                    <ng-icon name="lucideCheck" aria-label="Done" />
                  } @else {
                    {{ $index + 1 }}
                  }
                </span>
                <span class="min-w-0">
                  <span class="block font-medium wrap-anywhere">{{ step.name }}</span>
                  <span class="block text-sm wrap-anywhere font-normal text-muted-foreground">{{ step.state }}</span>
                </span>
                <ng-icon
                  name="lucideChevronDown"
                  class="text-lg transition-transform"
                  [class.rotate-180]="open() === step.test"
                  aria-hidden="true"
                />
              </button>
            </h2>
            @if (open() === step.test) {
              <app-calibration-step
                [test]="step.test"
                [about]="step.about"
                [filament]="name()"
                [printer]="printer()?.name"
                [process]="process()"
                [calibration]="step.latest"
                [outdated]="step.outdated"
                (changed)="calibrations.reload()"
              />
            }
          </li>
        }
      </ol>
    } @else {
      <p class="m-auto p-4 text-muted-foreground">
        {{ calibrations.isLoading() ? 'Loading' : 'The calibrations could not be read.' }}
      </p>
    }
  `,
})
export class CalibrationPage {
  readonly name = input.required<string>();

  protected readonly slicer = inject(Slicer);
  private readonly injector = inject(Injector);
  protected readonly short = shortName;

  /** An agent adds its suggestion at any time, so this keeps asking. */
  protected readonly calibrations = httpResource<Calibration[]>(() => ({
    url: '/api/calibrations',
    params: { filament: this.name() },
  }));
  /** Chosen here. Otherwise the one of the last test, because the values belong together. */
  protected readonly printerName = signal<string | undefined>(undefined);
  protected readonly printer = computed(() => {
    const printers = this.slicer.printers();
    const last = this.calibrations.hasValue() ? this.calibrations.value()[0]?.printer : undefined;
    const named = (wanted?: string) => printers.find(({ name }) => name === wanted);
    return named(this.printerName()) ?? named(last) ?? printers[0];
  });
  private readonly processes = httpResource<ProfileList>(() => {
    const printer = this.printer()?.profile;
    return printer ? { url: '/api/profiles/process', params: { printer } } : undefined;
  });
  protected readonly process = computed(() => {
    const profiles = this.processes.hasValue() ? this.processes.value().profiles : [];
    return defaultProcess(profiles.map(({ name }) => name));
  });

  protected readonly steps = computed(() => {
    const all = this.calibrations.hasValue() ? this.calibrations.value() : [];
    return CALIBRATION_TESTS.map((test) => {
      const mine = all.filter((calibration) => calibration.test === test);
      const [latest] = mine;
      const saved = mine.find(({ result }) => result)?.result;
      return {
        ...{ test, latest, ...STEPS[test], done: !!latest?.result },
        // Sliced with the values from before another step saved its result.
        outdated: all.some(({ result }) => !!result && !!latest && result.at > latest.createdAt),
        state:
          latest && !latest.result
            ? this.progress(latest)
            : saved
              ? `${valueText(test, saved.value)}, ${day(saved.at)}`
              : 'Not calibrated yet',
      };
    });
  });
  /** Changes once the steps of a profile are known, but not with every refresh. */
  private readonly loaded = computed(() =>
    this.calibrations.hasValue() ? this.name() : undefined,
  );
  /** Starts with the first step that has no result. Later the user decides. */
  protected readonly open = linkedSignal<string | undefined, CalibrationTest | undefined>({
    source: this.loaded,
    computation: () => untracked(() => this.steps().find((step) => !step.done)?.test),
  });

  constructor() {
    const timer = setInterval(
      () => !document.hidden && this.calibrations.hasValue() && this.calibrations.reload(),
      REFRESH_MS,
    );
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected toggle(test: CalibrationTest, heading: HTMLElement): void {
    this.open.set(this.open() === test ? undefined : test);
    // The step above closes at the same time, which would push this one out of view.
    afterNextRender(() => heading.scrollIntoView({ block: 'nearest' }), {
      injector: this.injector,
    });
  }

  private progress({ test, jobId, photos, suggestion }: Calibration): string {
    if (suggestion) return `Suggested: ${valueText(test, suggestion.value)}`;
    if (photos.length) return 'Waits for a value';
    const printed = this.slicer.spools().some((s) => s.prints.some((p) => p.jobId === jobId));
    return printed ? 'Waits for a photo' : 'Waits for the print';
  }
}
