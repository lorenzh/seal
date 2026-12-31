import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { errorText, Seal } from '../api/seal';
import type { Camera } from '../api/types';

/** The id that stands for the camera in the printer, and how many a printer can have. As on the server. */
const BUILT_IN = 'printer';
const MOST = 3;

/** Which cameras watch a printer. Saved at once, apart from the other details of the printer. */
@Component({
  selector: 'app-camera-picks',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmCheckbox, RouterLink],
  host: { class: 'grid grid-cols-[minmax(0,1fr)]' },
  template: `
    <fieldset class="grid grid-cols-[minmax(0,1fr)]" aria-describedby="cameras-help">
      <legend class="mb-1 font-medium">Cameras</legend>
      @for (option of options(); track option.id) {
        <label class="flex min-h-11 items-center gap-3 py-1">
          <hlm-checkbox
            [checked]="option.on"
            [disabled]="!option.on && full()"
            (checkedChange)="choose(option.id, $event)"
          />
          <span class="min-w-0 flex-1 wrap-anywhere">
            {{ option.name }}
            @if (option.note) {
              <span class="block text-sm text-muted-foreground">{{ option.note }}</span>
            }
          </span>
        </label>
      }
    </fieldset>
    @if (problem(); as text) {
      <p role="alert" class="text-destructive">{{ text }}</p>
    }
    <div id="cameras-help" class="grid gap-1 text-sm text-muted-foreground">
      <p>
        Up to {{ most }}, for more angles. The live view starts with the one that you ticked first. The print monitoring
        looks through all of them, so each one costs more requests and can raise a false alarm.
      </p>
    </div>
    <a
      class="flex min-h-11 items-center justify-self-start text-coral underline underline-offset-3"
      routerLink="/settings/cameras/new"
      [queryParams]="{ printer: printer() }"
      >Add a camera</a
    >
  `,
})
export class CameraPicks {
  readonly printer = input.required<string>();
  /** The ids that the server has. */
  readonly saved = input.required<string[]>();

  private readonly seal = inject(Seal);
  protected readonly most = MOST;
  private readonly cameras = httpResource<Camera[]>(() => '/api/cameras');
  protected readonly problem = computed(() => {
    const error = this.cameras.error();
    return error && errorText(error);
  });
  /** What the server has by now. */
  private readonly kept = linkedSignal(() => this.saved());
  private readonly chosen = linkedSignal(() => this.saved());
  private last = 0;
  protected readonly full = computed(() => this.chosen().length >= MOST);
  protected readonly options = computed(() => {
    const own = this.cameras.hasValue() ? this.cameras.value() : [];
    const all = [
      {
        id: BUILT_IN,
        name: 'From the printer',
        note: 'When the printer has one that Seal can read',
      },
      ...own.map(({ id, name, printers }) => {
        const others = printers.filter((printer) => printer !== this.printer());
        const note = others.length
          ? `Watches ${others.join(' and ')} too. The monitoring could then pause the wrong print.`
          : '';
        return { id, name, note };
      }),
    ];
    return all.map((option) => ({ ...option, on: this.chosen().includes(option.id) }));
  });

  protected async choose(id: string, on: boolean): Promise<void> {
    const others = this.chosen().filter((other) => other !== id);
    const cameras = on ? [...others, id] : others;
    const turn = ++this.last;
    this.chosen.set(cameras);
    if (await this.seal.save(() => this.seal.chooseCameras(this.printer(), cameras))) {
      this.kept.set(cameras);
    }
    // Something else was ticked in the meantime, and that is still on its way.
    if (turn === this.last) this.chosen.set(this.kept());
  }
}
