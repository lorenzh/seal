import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { HEX_COLOR } from '../ui/format';

const [EMPTY, FULL] = [70, 154];
const CORAL = '#f0786a';
const INK = '#12100e';

/** A spool of filament around 0,0 and 200 in radius. */
@Component({
  selector: 'svg:g[appSpoolDrawing]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { stroke: INK, 'stroke-linejoin': 'round' },
  template: `
    <svg:circle r="189" fill="#e0a526" [attr.stroke-width]="simple() ? 34 : 22" />
    <svg:circle r="156" fill="#fff6e6" [attr.stroke-width]="simple() ? 0 : 14" />
    <svg:circle [attr.r]="radius()" [attr.fill]="fill()" [attr.stroke-width]="simple() ? 20 : 12" />
    @for (ring of rings(); track ring) {
      <svg:circle [attr.r]="ring" fill="none" stroke-width="10" [attr.stroke]="line()" />
    }
    @if (!simple()) {
      <svg:path d="M0 0V-150M0 0L129.9 75M0 0L-129.9 75" stroke-width="40" />
    }
    <svg:circle r="64" fill="#e0a526" [attr.stroke-width]="simple() ? 20 : 14" />
    <svg:path
      d="M0 0V-163M0 0L141.2 81.5M0 0L-141.2 81.5"
      stroke="#e0a526"
      [attr.stroke-width]="simple() ? 34 : 26"
    />
    <svg:circle r="30" fill="${INK}" stroke="none" />
  `,
})
export class SpoolDrawing {
  /** How much filament is on it, from 0 to 1. */
  readonly filled = input(1);
  readonly color = input<string>();
  /** Fewer and thicker lines, for small sizes. */
  readonly simple = input(false);

  protected readonly radius = computed(() => EMPTY + (FULL - EMPTY) * this.filled());
  protected readonly rings = computed(() =>
    this.simple() ? [] : [124, 94].filter((ring) => ring < this.radius() - 8),
  );
  protected readonly fill = computed(() => {
    const color = this.color() ?? '';
    return HEX_COLOR.test(color) ? color : CORAL;
  });
  /** Dark lines do not show on dark filament. */
  protected readonly line = computed(() => (isDark(this.fill()) ? '#6a707a' : INK));
}

function isDark(color: string): boolean {
  const [red, green, blue] = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
  return red * 0.3 + green * 0.59 + blue * 0.11 < 70;
}
