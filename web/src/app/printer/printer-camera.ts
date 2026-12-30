import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';

import type { Area } from '../api/types';
import { WHOLE } from '../settings/area';

/** Enough to follow a print, and a third of the data of the printer's own stream. */
const PICTURE_MS = 200;
const RETRY_MS = 5_000;

/** One camera of a printer. It loads only while the page is visible. */
@Component({
  selector: 'app-printer-camera',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative block max-h-[50dvh] w-full overflow-hidden bg-muted',
    '[style.aspect-ratio]': 'ratio()',
  },
  template: `
    <canvas
      #picture
      role="img"
      class="size-full"
      [class]="area() ? 'object-contain' : 'object-cover'"
      [class.invisible]="state() !== 'live'"
      [attr.aria-label]="'Camera of ' + printer() + ': ' + camera()"
    ></canvas>
    @if (state() !== 'live') {
      <p class="absolute inset-0 grid place-items-center p-4 text-center text-muted-foreground">
        {{ state() === 'waiting' ? 'Waiting for the camera' : 'No picture from the camera. Trying again.' }}
      </p>
    }
  `,
})
export class PrinterCamera {
  readonly printer = input.required<string>();
  /** Its name. */
  readonly camera = input.required<string>();
  /** The only part to show, for every picture from now on. */
  readonly area = input<Area>();
  /** Of the whole picture. Most cameras are like this, so usually nothing jumps. */
  private readonly shape = signal(16 / 9);
  protected readonly ratio = computed(() => {
    const area = this.area();
    return area ? (this.shape() * area.width) / area.height : 16 / 9;
  });
  protected readonly state = signal<'waiting' | 'live' | 'lost'>('waiting');
  private readonly picture = viewChild.required<ElementRef<HTMLCanvasElement>>('picture');
  private readonly visible = signal(!document.hidden);

  constructor() {
    const look = () => this.visible.set(!document.hidden);
    document.addEventListener('visibilitychange', look);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', look));

    effect((onCleanup) => {
      const canvas = this.picture().nativeElement;
      const [printer, camera] = [this.printer(), this.camera()].map(encodeURIComponent);
      const url = `/api/printers/${printer}/photo?camera=${camera}`;
      if (!this.visible()) return;
      const stop = new AbortController();
      onCleanup(() => stop.abort());
      this.state.set('waiting');
      void this.watch(url, canvas, stop.signal);
    });
  }

  /** One picture after the other, so that a slow connection shows fewer and not old ones. */
  private async watch(url: string, canvas: HTMLCanvasElement, stop: AbortSignal): Promise<void> {
    while (!stop.aborted) {
      const next = Date.now() + PICTURE_MS;
      try {
        const picture = await load(url, stop);
        if (!stop.aborted) {
          this.shape.set(picture.width / picture.height);
          draw(picture, canvas, this.area() ?? WHOLE);
        }
        picture.close();
        if (stop.aborted) return;
        this.state.set('live');
        await pause(next - Date.now(), stop);
      } catch {
        if (stop.aborted) return;
        this.state.set('lost');
        await pause(RETRY_MS, stop);
      }
    }
  }
}

async function load(url: string, stop: AbortSignal): Promise<ImageBitmap> {
  const signal = AbortSignal.any([stop, AbortSignal.timeout(RETRY_MS * 2)]);
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return createImageBitmap(await response.blob());
}

function draw(picture: ImageBitmap, canvas: HTMLCanvasElement, area: Area): void {
  const [left, top] = [(picture.width * area.x) / 100, (picture.height * area.y) / 100];
  const width = Math.round((picture.width * area.width) / 100);
  const height = Math.round((picture.height * area.height) / 100);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  canvas.getContext('2d')?.drawImage(picture, left, top, width, height, 0, 0, width, height);
}

function pause(ms: number, stop: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.max(0, ms));
    stop.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
