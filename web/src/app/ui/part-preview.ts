import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBox } from '@ng-icons/lucide';
import { HEX_COLOR } from './format';

/** A small picture of an uploaded model in the colour of its filament, or grey when it is not known. */
@Component({
  selector: 'app-part-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  providers: [provideIcons({ lucideBox })],
  host: {
    'aria-hidden': 'true',
    class:
      'grid size-12 @max-[15rem]:size-6 flex-none place-items-center overflow-hidden rounded-lg bg-muted p-1',
  },
  template: `
    @if (failed()) {
      <ng-icon name="lucideBox" class="text-xl text-muted-foreground" />
    } @else {
      <span class="part" [style.--picture]="'url(' + url() + ')'" [style.--part]="fill()">
        <img [src]="url()" alt="" loading="lazy" width="40" height="40" (error)="failed.set(true)" />
      </span>
    }
  `,
  styles: `
    /* The picture is grey. Its outline cuts the colour out, its shades darken it. */
    .part {
      display: block;
      width: 100%;
      isolation: isolate;
      mask: var(--picture) center / contain no-repeat;
      /* A little grey keeps the edges of black parts visible. */
      background: color-mix(in oklab, var(--part) 80%, #9a9a9a);
    }
    :host-context(.dark) .part {
      background: color-mix(in oklab, var(--part) 60%, #b4b4b4);
    }
    img {
      width: 100%;
      height: auto;
      mix-blend-mode: multiply;
    }
  `,
})
export class PartPreview {
  readonly modelId = input.required<string>();
  readonly color = input<string>();
  protected readonly url = computed(
    () => `/models/${encodeURIComponent(this.modelId())}/preview.png`,
  );
  protected readonly failed = linkedSignal({ source: this.url, computation: () => false });
  protected readonly fill = computed(() => {
    const color = this.color() ?? '';
    return HEX_COLOR.test(color) ? color : '#c4c9d2';
  });
}
