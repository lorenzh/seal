import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { SpoolDrawing } from './spool-drawing';

/** A turning spool next to a word like "Slicing". */
@Component({
  selector: 'app-spinner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SpoolDrawing],
  host: { class: 'inline-block size-6 flex-none', 'aria-hidden': 'true' },
  template: `
    <svg class="size-full motion-safe:animate-[spin_1.8s_linear_infinite]" viewBox="-210 -210 420 420">
      <g appSpoolDrawing [color]="color()" [simple]="true"></g>
    </svg>
  `,
})
export class Spinner {
  readonly color = input<string>();
}
