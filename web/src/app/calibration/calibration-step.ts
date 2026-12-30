import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCamera, lucideCopy, lucideX } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmToggleGroup, HlmToggleGroupItem } from '@spartan-ng/helm/toggle-group';
import { Seal, showError } from '../api/seal';
import type { Calibration, CalibrationTest } from '../api/types';
import { Spinner } from '../mascot/spinner';
import { duration, grams, shortName } from '../ui/format';
import { PartViewer } from '../viewer/part-viewer';
import { heightOf, valueAtHeight, valueText } from './reading';
import { shrinkPhoto } from './shrink-photo';

/** One test: slice it, print it, add a photo, choose the value. */
@Component({
  selector: 'app-calibration-step',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Spinner,
    HlmButton,
    HlmInput,
    HlmLabel,
    HlmToggleGroup,
    HlmToggleGroupItem,
    NgIcon,
    PartViewer,
    RouterLink,
  ],
  providers: [provideIcons({ lucideCamera, lucideCopy, lucideX })],
  template: `
    <input #file type="file" accept="image/*" class="hidden" (change)="addPhoto(file)" />

    @if (calibration(); as current) {
      <div class="grid grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-1 pb-5 xl:grid-cols-[minmax(0,1fr)_22rem] xl:gap-6">
        <div class="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-2">
          @if (photo(); as name) {
            <img
              class="max-h-[48dvh] xl:max-h-[60dvh] w-full rounded-xl bg-muted object-contain"
              [src]="photoUrl(name)"
              alt="Photo of the test print"
            />
            <div class="flex flex-wrap gap-2">
              @for (name of current.photos; track name) {
                <button
                  type="button"
                  class="size-14 overflow-hidden rounded-lg border-2 border-transparent outline-none focus-visible:ring-3 aria-pressed:border-coral"
                  [attr.aria-pressed]="name === photo()"
                  [attr.aria-label]="'Show photo ' + ($index + 1)"
                  (click)="photo.set(name)"
                >
                  <img class="size-full object-cover" [src]="photoUrl(name)" alt="" />
                </button>
              }
              @if (!current.result) {
                <button hlmBtn variant="outline" class="h-14!" [disabled]="busy()" (click)="file.click()">
                  <ng-icon name="lucideCamera" />Another
                </button>
                <button hlmBtn variant="ghost" class="h-14!" [disabled]="busy()" (click)="removePhoto(name)">
                  <ng-icon name="lucideX" />Remove
                </button>
              }
            </div>
          } @else if (job()?.status === 'done') {
            @defer (on immediate) {
              <app-part-viewer
                class="h-[44dvh] overflow-hidden max-sm:-mx-4 sm:rounded-xl"
                [modelId]="job()!.request.modelId"
                [jobId]="current.jobId"
                [color]="color()"
              />
            } @placeholder {
              <div class="h-[44dvh] rounded-xl bg-haze"></div>
            }
          } @else {
            <p class="flex h-[44dvh] items-center justify-center gap-2 rounded-xl bg-haze text-muted-foreground">
              @if (job()?.status !== 'failed') {
                <app-spinner [color]="color()" />
              }
              {{ job()?.status === 'failed' ? 'Slicing failed' : 'Slicing' }}
            </p>
          }
        </div>

        <div class="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
          @if (current.result; as result) {
            <p>
              <span class="block text-xl font-medium tabular-nums">{{ text(result.value) }}</span>
              <span class="text-muted-foreground">Saved in the profile. It was {{ text(current.before) }}.</span>
            </p>
            <button hlmBtn variant="outline" [disabled]="busy()" (click)="start()">Test again</button>
          } @else {
            @if (job(); as job) {
              @if (outdated() && !printed() && !current.photos.length) {
                <p>The profile has a new value since this test was sliced.</p>
                <button hlmBtn [disabled]="busy()" (click)="start()">Prepare it again</button>
              } @else if (job.status === 'done' && !current.photos.length) {
                <p class="tabular-nums">
                  {{ time(job.result.printSeconds) }}, {{ weight(job.result.filamentGrams) }}
                </p>
                <div class="grid grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))] gap-2">
                  <a hlmBtn [variant]="printed() ? 'outline' : 'default'" [routerLink]="['/jobs', job.id]">
                    {{ printed() ? 'Print again' : 'Go to print' }}
                  </a>
                  <button hlmBtn [variant]="printed() ? 'default' : 'outline'" [disabled]="busy()" (click)="file.click()">
                    <ng-icon name="lucideCamera" />{{ busy() ? 'Sending' : 'Add photo' }}
                  </button>
                </div>
              } @else if (job.status === 'failed') {
                <p role="alert" class="text-destructive">{{ job.error }}</p>
                <button hlmBtn [disabled]="busy()" (click)="start()">Try again</button>
              }
            }

            <p class="text-muted-foreground">{{ current.howToRead }}</p>

            @if (current.photos.length) {
              @if (current.suggestion; as suggestion) {
                <div class="rounded-xl bg-secondary p-4">
                  <p class="font-medium tabular-nums">Suggested: {{ text(suggestion.value) }}</p>
                  <p class="mt-1">{{ suggestion.reason }}</p>
                </div>
              } @else {
                <div class="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl bg-secondary p-4">
                  <p>Read the value yourself, or send this to Claude or Codex. The suggestion appears here.</p>
                  <button hlmBtn variant="outline" class="h-auto! min-h-11 py-2 whitespace-normal! lg:min-h-9" (click)="copyQuestion()">
                    <ng-icon name="lucideCopy" />Copy the question
                  </button>
                </div>
              }

              <div class="grid gap-1.5">
                @if (scale(); as scale) {
                  @if (scale.kind === 'samples') {
                    <span hlmLabel [id]="'value-' + test()">{{ test() === 'flow' ? 'Best pad' : 'Best block' }}</span>
                    <div
                      hlmToggleGroup
                      type="single"
                      [value]="chosen()"
                      (valueChange)="chosen.set($any($event) ?? undefined)"
                      [attr.aria-labelledby]="'value-' + test()"
                      class="grid w-full grid-cols-[repeat(auto-fit,minmax(4.25rem,1fr))] switch-frame gap-0.5"
                    >
                      @for (sample of scale.samples; track sample.value) {
                        <button hlmToggleGroupItem class="switch-item px-1! tabular-nums" [value]="sample.value">
                          {{ sample.label }}
                        </button>
                      }
                    </div>
                  } @else {
                    <label hlmLabel for="height">Best height in mm, from the plate</label>
                    <input
                      hlmInput
                      #height
                      id="height"
                      type="number"
                      inputmode="decimal"
                      step="any"
                      min="0"
                      [max]="scale.millimeters"
                      [value]="chosen() === undefined ? '' : heightOf(scale, chosen()!)"
                      (change)="chooseHeight(height.value)"
                    />
                  }
                }
              </div>
              <button hlmBtn class="h-auto! min-h-11 py-2 whitespace-normal! lg:min-h-9" [disabled]="chosen() === undefined || busy()" (click)="accept()">
                {{ chosen() === undefined ? 'Save in the profile' : 'Save ' + text(chosen()!) + ' in the profile' }}
              </button>
            }
          }
        </div>
      </div>
    } @else {
      <div class="grid gap-4 px-4 pt-1 pb-5 sm:max-w-md">
        <p class="text-muted-foreground">{{ about() }}</p>
        <button hlmBtn [disabled]="busy() || !process()" (click)="start()">
          {{ busy() ? 'Preparing' : 'Prepare the test print' }}
        </button>
      </div>
    }
  `,
})
export class CalibrationStep {
  readonly test = input.required<CalibrationTest>();
  readonly about = input.required<string>();
  readonly filament = input.required<string>();
  /** The name of the printer to test on. */
  readonly printer = input<string>();
  readonly process = input<string>();
  readonly calibration = input<Calibration>();
  /** The profile got new values after this test was sliced. */
  readonly outdated = input(false);
  readonly changed = output<void>();

  private readonly seal = inject(Seal);
  protected readonly time = duration;
  protected readonly weight = grams;
  protected readonly heightOf = heightOf;
  protected readonly busy = signal(false);

  protected readonly scale = computed(() => this.calibration()?.scale);
  protected readonly job = computed(() =>
    this.seal.jobs().find((job) => job.id === this.calibration()?.jobId),
  );
  protected readonly printed = computed(() =>
    this.seal.spools().some((s) => s.prints.some((p) => p.jobId === this.calibration()?.jobId)),
  );
  protected readonly color = computed(
    () => this.seal.spools().find((s) => s.filamentProfile === this.filament())?.color,
  );
  /** The newest photo, until the user picks another one. */
  protected readonly photo = linkedSignal(() => this.photoNames().at(-1));
  private readonly photoNames = computed(() => this.calibration()?.photos ?? [], {
    equal: (a, b) => a.join() === b.join(),
  });
  private readonly suggested = computed(() => this.calibration()?.suggestion?.value);
  private readonly id = computed(() => this.calibration()?.id);
  /** A suggestion only fills this in. The user can choose another value. */
  protected readonly chosen = linkedSignal<{ id?: string; suggested?: number }, number | undefined>(
    {
      source: () => ({ id: this.id(), suggested: this.suggested() }),
      computation: ({ id, suggested }, previous) =>
        suggested ?? (previous?.source.id === id ? previous?.value : undefined),
    },
  );

  protected text(value: number): string {
    return valueText(this.test(), value);
  }

  protected photoUrl(name: string): string {
    return `/api/calibrations/${this.id()}/photos/${name}`;
  }

  protected chooseHeight(text: string): void {
    const scale = this.scale();
    const millimeters = Number(text);
    const valid = text !== '' && scale?.kind === 'height' && millimeters >= 0;
    this.chosen.set(
      valid && millimeters <= scale.millimeters ? valueAtHeight(scale, millimeters) : undefined,
    );
  }

  protected start(): Promise<void> {
    return this.run(async () => {
      const [printer, process] = [this.printer(), this.process()];
      if (!printer || !process) return;
      await this.seal.startCalibration({
        ...{ filament: this.filament(), test: this.test(), printer, process },
      });
    });
  }

  protected addPhoto(input: HTMLInputElement): Promise<void> {
    const [file, id] = [input.files?.[0], this.id()];
    input.value = '';
    return this.run(async () => {
      if (file && id) await this.seal.addPhoto(id, await shrinkPhoto(file));
    });
  }

  protected removePhoto(name: string): Promise<void> {
    return this.run(async () => {
      const id = this.id();
      if (id) await this.seal.removePhoto(id, name);
    });
  }

  protected accept(): Promise<void> {
    return this.run(async () => {
      const [id, value] = [this.id(), this.chosen()];
      if (!id || value === undefined) return;
      await this.seal.acceptCalibration(id, value);
      toast.success(`${this.text(value)} is in the profile`);
    });
  }

  protected async copyQuestion(): Promise<void> {
    const question = `Look at the photos of the ${this.test().replace('_', ' ')} calibration for ${shortName(this.filament())} on the Seal server and suggest a value. Its id is ${this.id()}.`;
    try {
      await navigator.clipboard.writeText(question);
      toast.success('Copied');
    } catch {
      // Without HTTPS browsers keep the clipboard closed.
      window.prompt('Copy this question', question);
    }
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    try {
      await action();
      this.changed.emit();
    } catch (error) {
      showError(error);
    } finally {
      this.busy.set(false);
    }
  }
}
