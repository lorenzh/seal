import {
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import type { Area } from '../api/types';
import { areaBetween, type Corner, moved, type Point, sameArea, WHOLE, withCorner } from './area';

const CORNERS: (Corner & { label: string })[] = [
  { label: 'Top left corner', right: false, bottom: false },
  { label: 'Top right corner', right: true, bottom: false },
  { label: 'Bottom left corner', right: false, bottom: true },
  { label: 'Bottom right corner', right: true, bottom: true },
];
const STEPS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
/** Below this it was a tap, in percent of the picture. */
const TAP = 2;

/** Lets the owner choose a part of a picture, with a finger, a mouse or the arrow keys. */
@Component({
  selector: 'app-area-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton],
  host: { class: 'grid grid-cols-[minmax(0,1fr)] gap-2' },
  template: `
    <!-- The corners reach over the edge of the picture. -->
    <div
      #frame
      class="relative m-2 w-fit touch-none select-none"
      role="group"
      aria-label="Area for the print monitoring"
      (pointerdown)="start($event)"
      (pointermove)="drag?.($event)"
      (pointerup)="end()"
      (pointercancel)="end()"
    >
      <div class="relative overflow-hidden rounded-lg bg-muted">
        <img
          class="block max-h-[65dvh] max-w-full"
          alt="What the camera sees now"
          draggable="false"
          [src]="picture()"
          (error)="broken.emit()"
        />
        <div
          class="absolute border-2 border-white shadow-[0_0_0_200rem_rgb(0_0_0/0.65)] outline-1 outline-black"
          [class.cursor-move]="!whole()"
          [style.left.%]="area().x"
          [style.top.%]="area().y"
          [style.width.%]="area().width"
          [style.height.%]="area().height"
        ></div>
      </div>
      @for (corner of corners; track corner.label) {
        <button
          type="button"
          class="absolute grid size-11 -translate-1/2 place-items-center rounded-full outline-none focus-visible:ring-3"
          [class]="corner.right === corner.bottom ? 'cursor-nwse-resize' : 'cursor-nesw-resize'"
          [attr.aria-label]="corner.label"
          aria-describedby="area-now"
          [style.left.%]="area().x + (corner.right ? area().width : 0)"
          [style.top.%]="area().y + (corner.bottom ? area().height : 0)"
          (pointerdown)="start($event, corner)"
          (keydown)="nudge($event, corner)"
          (keyup)="settle($event)"
        >
          <span class="size-4 rounded-full border-2 border-black bg-white"></span>
        </button>
      }
    </div>
    <p id="area-now" class="text-sm text-muted-foreground" aria-live="polite">{{ now() }}</p>
    <button
      hlmBtn
      type="button"
      variant="outline"
      class="h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9"
      [disabled]="whole()"
      (click)="useWhole()"
    >
      Use the whole picture
    </button>
  `,
})
export class AreaPicker {
  readonly picture = input.required<string>();
  readonly area = model.required<Area>();
  /** Someone let go of it, so this is what they want. */
  readonly chosen = output<Area>();
  /** The picture cannot be shown. */
  readonly broken = output<void>();

  protected readonly corners = CORNERS;
  private readonly frame = viewChild.required<ElementRef<HTMLElement>>('frame');
  protected readonly whole = computed(() => sameArea(this.area(), WHOLE));
  protected readonly now = computed(() => {
    const { x, y, width, height } = this.area();
    if (this.whole()) return 'The whole picture';
    return `${x} to ${x + width} % from the left, ${y} to ${y + height} % from the top`;
  });
  protected drag?: (event: PointerEvent) => void;
  private before = WHOLE;

  protected start(event: PointerEvent, corner?: Corner): void {
    // The picture under a corner starts nothing of its own, and neither does a second finger.
    event.stopPropagation();
    if (event.button !== 0 || !event.isPrimary) return;
    const from = this.pointOf(event);
    const before = this.area();
    this.before = before;
    this.frame().nativeElement.setPointerCapture?.(event.pointerId);
    const inside =
      from.x >= before.x &&
      from.x <= before.x + before.width &&
      from.y >= before.y &&
      from.y <= before.y + before.height;
    let began = false;
    this.drag = (next) => {
      const to = this.pointOf(next);
      const by = { x: to.x - from.x, y: to.y - from.y };
      began ||= Math.max(Math.abs(by.x), Math.abs(by.y)) >= TAP;
      if (corner) {
        const at = {
          x: before.x + (corner.right ? before.width : 0) + by.x,
          y: before.y + (corner.bottom ? before.height : 0) + by.y,
        };
        this.area.set(withCorner(before, corner, at));
      } else if (began) {
        // There is no place to move the whole picture to.
        const move = inside && !sameArea(before, WHOLE);
        this.area.set(move ? moved(before, by) : areaBetween(from, to));
      }
    };
  }

  protected end(): void {
    if (!this.drag) return;
    this.drag = undefined;
    if (!sameArea(this.area(), this.before)) this.chosen.emit(this.area());
  }

  protected nudge(event: KeyboardEvent, corner: Corner): void {
    const step = STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    const far = event.shiftKey ? 10 : 1;
    const { x, y, width, height } = this.area();
    const at = {
      x: x + (corner.right ? width : 0) + step.x * far,
      y: y + (corner.bottom ? height : 0) + step.y * far,
    };
    this.area.set(withCorner(this.area(), corner, at));
  }

  /** Holding a key down is one change. */
  protected settle({ key }: KeyboardEvent): void {
    if (STEPS[key]) this.chosen.emit(this.area());
  }

  protected useWhole(): void {
    this.area.set(WHOLE);
    this.chosen.emit(WHOLE);
  }

  private pointOf({ clientX, clientY }: PointerEvent): Point {
    const { left, top, width, height } = this.frame().nativeElement.getBoundingClientRect();
    return { x: ((clientX - left) / width) * 100, y: ((clientY - top) / height) * 100 };
  }
}
