import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { HEX_COLOR } from './format';

/** The colour of a filament, or an empty ring when it is not known. */
@Component({
  selector: 'app-color-dot',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'aria-hidden': 'true',
    class: 'inline-block size-3.5 flex-none rounded-full border border-foreground/35',
    '[style.background]': 'fill()',
  },
  template: '',
})
export class ColorDot {
  readonly color = input<string>();
  protected readonly fill = computed(() => {
    const color = this.color() ?? '';
    return HEX_COLOR.test(color) ? color : 'transparent';
  });
}
