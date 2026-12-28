import {
  afterNextRender,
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
import { Daylight } from './daylight';
import { skyColors, starlight } from './sky-colors';

const CELL = 224;

/** A small sky. During a print the sun or the moon travels from its start to its end. */
@Component({
  selector: 'app-sky-strip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block overflow-hidden', 'aria-hidden': 'true' },
  // Absolute, or the size of the drawing pushes its box, which makes the drawing larger again.
  template: '<canvas #canvas class="absolute inset-0 size-full"></canvas>',
})
export class SkyStrip {
  /** From 0 to 1, or undefined when nothing prints. */
  readonly progress = input<number>();

  private readonly daylight = inject(Daylight);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly size = signal({ width: 0, height: 0 });
  private readonly sheet = signal<HTMLImageElement | undefined>(undefined);

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const image = new Image();
      image.onload = () => this.sheet.set(image);
      image.src = 'images/sky.webp';
      const observer = new ResizeObserver(([entry]) => {
        const { width, height } = entry.contentRect;
        this.size.set({ width, height });
      });
      observer.observe(this.canvas().nativeElement);
      destroyRef.onDestroy(() => observer.disconnect());
    });
    effect(() => this.draw());
  }

  private draw(): void {
    const { width, height } = this.size();
    const [hour, night] = [this.daylight.hour(), this.daylight.night()];
    const [progress, sheet] = [this.progress(), this.sheet()];
    const canvas = this.canvas().nativeElement;
    const c = canvas.getContext('2d');
    if (!c || !width) return;
    canvas.width = width * devicePixelRatio;
    canvas.height = height * devicePixelRatio;
    c.scale(devicePixelRatio, devicePixelRatio);

    const sky = c.createLinearGradient(0, 0, 0, height);
    skyColors(hour).forEach((color, i) => {
      sky.addColorStop([0, 0.6, 1][i], color);
    });
    c.fillStyle = sky;
    c.fillRect(0, 0, width, height);

    let seed = 29;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    c.fillStyle = '#fff';
    for (let i = 0; i < 26; i++) {
      c.globalAlpha = starlight(hour) * (0.3 + random() * 0.5);
      c.beginPath();
      c.arc(random() * width, random() * height * 0.8, 0.4 + random() * 0.5, 0, 7);
      c.fill();
    }
    c.globalAlpha = 1;
    if (sheet) {
      const size = width * 0.34;
      const row = night ? CELL : 0;
      c.drawImage(
        sheet,
        CELL * 2,
        row,
        CELL * 2,
        CELL,
        width * 0.08,
        height * 0.34,
        size,
        size / 2,
      );
    }

    const at = (share: number) => ({
      x: 14 + (width - 28) * share,
      y: height - 12 - (height - 30) * Math.sin(Math.PI * share),
    });
    if (progress !== undefined) {
      c.setLineDash([1, 5]);
      c.lineCap = 'round';
      c.lineWidth = 1.5;
      c.strokeStyle = night ? '#ffffff99' : '#1b234077';
      c.beginPath();
      for (let share = progress; share <= 1; share += 0.02) c.lineTo(at(share).x, at(share).y);
      c.stroke();
    }

    const { x, y } = at(progress ?? 0.5);
    const radius = 9;
    const glow = c.createRadialGradient(x, y, 0, x, y, 34);
    glow.addColorStop(0, night ? '#c8d6ff66' : '#fff0bebb');
    glow.addColorStop(1, night ? '#c8d6ff00' : '#fff0be00');
    c.fillStyle = glow;
    c.fillRect(0, 0, width, height);
    if (night && sheet) {
      c.drawImage(sheet, CELL * 8, 0, CELL, CELL, x - radius, y - radius, radius * 2, radius * 2);
    } else {
      c.fillStyle = '#fffbe6';
      c.beginPath();
      c.arc(x, y, radius, 0, 7);
      c.fill();
    }
  }
}
