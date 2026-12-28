import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { save, saved } from '../ui/saved';

/** Enough to follow a print, and a third of the data of the printer's own stream. */
const PICTURE_MS = 200;
const RETRY_MS = 5_000;
const HIDDEN_KEY = 'printers.camera.hidden';

/** The camera of a printer, as long as someone looks at the page. */
@Component({
  selector: 'app-printer-camera',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton],
  host: { class: 'block' },
  template: `
    @if (shown()) {
      <div class="relative aspect-video overflow-hidden bg-muted">
        <canvas
          #picture
          role="img"
          class="size-full object-cover"
          [class.invisible]="state() !== 'live'"
          [attr.aria-label]="'Camera of ' + printer()"
        ></canvas>
        @if (state() !== 'live') {
          <p class="absolute inset-0 grid place-items-center p-4 text-center text-muted-foreground">
            {{ state() === 'waiting' ? 'Waiting for the camera' : 'No picture from the camera. Trying again.' }}
          </p>
        }
      </div>
    }
    <button hlmBtn variant="ghost" class="mx-1 mt-1 px-3 text-blue" (click)="toggle()">
      {{ shown() ? 'Hide camera' : 'Show camera' }}
    </button>
  `,
})
export class PrinterCamera {
  readonly printer = input.required<string>();
  protected readonly shown = signal(saved(HIDDEN_KEY) !== 'yes');
  protected readonly state = signal<'waiting' | 'live' | 'lost'>('waiting');
  private readonly picture = viewChild<ElementRef<HTMLCanvasElement>>('picture');
  private readonly visible = signal(!document.hidden);

  constructor() {
    const look = () => this.visible.set(!document.hidden);
    document.addEventListener('visibilitychange', look);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', look));

    effect((onCleanup) => {
      const canvas = this.picture()?.nativeElement;
      const url = `/api/printers/${encodeURIComponent(this.printer())}/photo`;
      if (!canvas || !this.visible()) return;
      const stop = new AbortController();
      onCleanup(() => stop.abort());
      this.state.set('waiting');
      void this.watch(url, canvas, stop.signal);
    });
  }

  protected toggle(): void {
    this.shown.update((shown) => !shown);
    save(HIDDEN_KEY, this.shown() ? 'no' : 'yes');
  }

  /** One picture after the other, so that a slow connection shows fewer and not old ones. */
  private async watch(url: string, canvas: HTMLCanvasElement, stop: AbortSignal): Promise<void> {
    while (!stop.aborted) {
      const next = Date.now() + PICTURE_MS;
      try {
        await draw(url, canvas, stop);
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

async function draw(url: string, canvas: HTMLCanvasElement, stop: AbortSignal): Promise<void> {
  const signal = AbortSignal.any([stop, AbortSignal.timeout(RETRY_MS * 2)]);
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const picture = await createImageBitmap(await response.blob());
  if (!stop.aborted) {
    if (canvas.width !== picture.width) canvas.width = picture.width;
    if (canvas.height !== picture.height) canvas.height = picture.height;
    canvas.getContext('2d')?.drawImage(picture, 0, 0);
  }
  picture.close();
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
