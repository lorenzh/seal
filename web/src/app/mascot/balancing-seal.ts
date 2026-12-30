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
  untracked,
  viewChild,
} from '@angular/core';
import { type Act, GROUND, LENGTH, NECK, poseAt, SWAP, spin } from './balance';
import { SpoolDrawing } from './spool-drawing';

export type Mood = 'calm' | 'loading' | 'printing' | 'paused' | 'finished';

/**
 * The seal of Seal, with a spool on its nose. During a print the spool turns and its filament gets less,
 * and the seal moves for a moment with every percent. When the print is done it throws the empty spool and catches a full one.
 */
@Component({
  selector: 'app-balancing-seal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SpoolDrawing],
  host: { class: 'relative block overflow-hidden bg-water', 'aria-hidden': 'true' },
  // Absolute, or the size of the drawing pushes its box. The bottom of the drawing stays at the bottom.
  template: `
    <svg
      class="absolute inset-0 size-full"
      [attr.viewBox]="whole() ? '40 -340 880 1260' : '284 -425 600 925'"
      preserveAspectRatio="xMidYMax meet"
    >
      <g #body stroke="#12100E" stroke-width="24" stroke-linecap="round" stroke-linejoin="round" fill="#6F8FA8">
          <path d="M673 852 C688 890 823 899 855 873 C887 845 822 775 762 737 Z"/>
          <path fill="none" stroke-width="18" d="M765 835 Q785 853 786 882 M804 822 Q829 848 828 880"/>
          <path d="M349 573 C224 624 250 733 177 763 C233 640 117 635 128 729 C65 646 -4 757 116 803 C127 904 296 904 545 897 C702 893 766 804 778 713 Q795 604 710 515 Z"/>
          <path fill="#F9E6CC" stroke="none" d="M212 878 C354 811 388 830 503 792 C630 793 610 731 633 595 L713 527 Q794 604 778 713 C766 804 702 893 545 897 Q336 905 212 878 Z"/>
          <path fill="none" d="M116 803 C127 904 296 904 545 897 C702 893 766 804 778 713 Q795 604 710 515"/>
          <g fill="#1B2C4A" stroke="none">
            <ellipse cx="327" cy="657" rx="50" ry="26" transform="rotate(-38 327 657)"/>
            <ellipse cx="400" cy="674" rx="36" ry="20" transform="rotate(-38 400 674)"/>
            <ellipse cx="296" cy="740" rx="43" ry="23" transform="rotate(-38 296 740)"/>
          </g>
          <path d="M490 770 C454 830 491 900 591 900 C704 900 700 838 598 762"/>
          <path fill="none" stroke-width="18" d="M552 835 Q576 862 577 894 M605 830 Q630 858 630 892"/>
          <g #head>
            <path d="M351 501 C220 342 354 135 545 160 Q617 117 668 172 C766 269 755 374 707 463 C641 555 461 566 351 501 Z"/>
            <path fill="#F9E6CC" stroke="none" d="M510 158 C527 227 476 278 487 352 C500 440 599 418 613 526 Q696 496 707 463 C755 374 766 269 668 172 Q611 117 512 168 Z"/>
            <path fill="none" d="M351 501 C220 342 354 135 545 160 Q617 117 668 172 C766 269 755 374 707 463 C641 555 461 566 351 501 Z"/>
            <g fill="#1B2C4A" stroke="none">
              <ellipse cx="436" cy="216" rx="46" ry="23" transform="rotate(-34 436 216)"/>
              <ellipse cx="390" cy="286" rx="35" ry="19" transform="rotate(-38 390 286)"/>
              <ellipse cx="466" cy="271" rx="24" ry="16" transform="rotate(-38 466 271)"/>
            </g>
            <path fill="#1B2C4A" stroke-width="20" d="M584 122 C649 122 649 169 607 187 Q584 197 561 187 C519 169 519 122 584 122 Z"/>
            <path fill="none" d="M403 390 C381 352 417 314 457 330 M613 263 C650 299 688 268 663 226"/>
            <path fill="none" stroke-width="20" d="M563 252 Q525 264 510 298 M580 289 Q547 311 540 345"/>
          </g>
          <g #scarf fill="#F0786A">
            <path d="M336 477 C447 570 637 543 707 451 C793 553 626 626 516 615 Q412 613 342 567 Z"/>
            <path d="M347 524 Q248 471 176 562 Q141 611 211 616 Q293 626 347 559 Z"/>
            <path d="M347 512 C311 443 237 425 188 456 C154 478 233 562 347 525 Z"/>
            <circle cx="353" cy="538" r="46"/>
          </g>
        </g>
      <g #spool>
        <!-- In steps, so that a page that stays open for hours has little to draw. -->
        <g appSpoolDrawing [class]="mood() === 'printing' ? 'motion-safe:animate-[spin_12s_steps(240)_infinite]' : ''" [filled]="filled()" [color]="color()" [simple]="!whole()"></g>
      </g>
    </svg>
  `,
})
export class BalancingSeal {
  readonly mood = input<Mood>('calm');
  /** From 0 to 1, during a print. */
  readonly progress = input(0);
  /** The colour of the filament. */
  readonly color = input<string>();
  /** The whole seal, and not only its head with a larger spool for small places. */
  readonly whole = input(false);

  private readonly body = viewChild.required<ElementRef<SVGGElement>>('body');
  private readonly head = viewChild.required<ElementRef<SVGGElement>>('head');
  private readonly scarf = viewChild.required<ElementRef<SVGGElement>>('scarf');
  private readonly spool = viewChild.required<ElementRef<SVGGElement>>('spool');

  /** Whether the thrown spool is still the empty one. */
  private readonly empty = signal(false);
  protected readonly filled = computed(() => {
    if (this.mood() === 'printing' || this.mood() === 'paused')
      return 1 - Math.min(1, Math.max(0, this.progress()));
    return this.empty() ? 0 : 1;
  });

  private act: Act = 'rest';
  private time = 0;
  private angle = 0;
  private frame = 0;
  private hasPrinted = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.frame));
    effect(() => {
      const mood = this.mood();
      this.progress();
      this.whole();
      untracked(() => this.play(this.actFor(mood)));
    });
  }

  private actFor(mood: Mood): Act {
    if (mood === 'loading') return 'turn';
    if (mood === 'printing') {
      this.hasPrinted = true;
      return 'sway';
    }
    // A page that opens long after the print has nothing to celebrate.
    if (mood !== 'finished' || !this.hasPrinted) return 'rest';
    this.hasPrinted = false;
    return 'throw';
  }

  private play(act: Act): void {
    cancelAnimationFrame(this.frame);
    this.act = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'rest' : act;
    this.time = 0;
    this.empty.set(this.act === 'throw');
    this.draw();
    if (this.act === 'rest') return;
    let last = performance.now();
    const step = (now: number) => {
      // The browser stops calling this in the background.
      const passed = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      this.time += passed;
      this.angle = (this.angle + passed * spin(this.act, this.time)) % 360;
      if (this.time >= SWAP) this.empty.set(false);
      this.draw();
      if (this.time < LENGTH[this.act]) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  private draw(): void {
    const size = this.whole() ? 1 : 1.32;
    const { head, body, spool } = poseAt(this.act, this.time, size);
    const turn = (degrees: number) => `rotate(${degrees} ${NECK.x} ${NECK.y})`;
    const set = ({ nativeElement }: ElementRef<SVGGElement>, transform: string) =>
      nativeElement.setAttribute('transform', transform);
    set(this.body(), `translate(0 ${GROUND}) scale(1 ${body}) translate(0 ${-GROUND})`);
    set(this.head(), turn(head));
    set(this.scarf(), turn(head * 0.35));
    set(this.spool(), `translate(${spool.x} ${spool.y}) rotate(${this.angle}) scale(${size})`);
  }
}
