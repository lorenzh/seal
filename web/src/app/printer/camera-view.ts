import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { Seal } from '../api/seal';
import { PrinterCamera } from './printer-camera';

/** What the cameras of a printer see now. One picture at a time, with a switch when there are several. */
@Component({
  selector: 'app-camera-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, PrinterCamera],
  host: { class: 'grid grid-cols-[minmax(0,1fr)] gap-2' },
  template: `
    <app-printer-camera [class.rounded-xl]="rounded()" [printer]="printer()" [camera]="shown()" [area]="area()" />
    @if (cameras().length > 1) {
      <div class="flex flex-wrap gap-2" [class.px-4]="!rounded()" role="group" aria-label="Camera">
        @for (name of cameras(); track name) {
          <button
            hlmBtn
            type="button"
            class="h-auto min-h-11 max-w-full px-3 whitespace-normal wrap-anywhere lg:min-h-9"
            [variant]="name === shown() ? 'secondary' : 'outline'"
            [attr.aria-pressed]="name === shown()"
            (click)="shown.set(name)"
          >
            {{ name }}
          </button>
        }
      </div>
    }
  `,
})
export class CameraView {
  readonly printer = input.required<string>();
  /** Their names, as in the status of the printer. */
  readonly cameras = input.required<string[]>();
  /** For a picture that does not reach the edges of its sheet. */
  readonly rounded = input(false, { transform: booleanAttribute });
  private readonly seal = inject(Seal);
  /** The part that the owner wants to see, or all of it. */
  protected readonly area = computed(() => {
    const printer = this.seal.printers().find(({ name }) => name === this.printer());
    return printer?.online ? printer.status.liveAreas?.[this.shown()] : undefined;
  });
  /** As text, because the server sends the same names again and again. */
  private readonly names = computed(() => JSON.stringify([this.printer(), this.cameras()]));
  protected readonly shown = linkedSignal<string, string>({
    source: () => this.names(),
    computation: (names, previous) => {
      const [, cameras] = JSON.parse(names) as [string, string[]];
      return previous && cameras.includes(previous.value) ? previous.value : (cameras[0] ?? '');
    },
  });
}
