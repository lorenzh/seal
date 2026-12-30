import { Directive, ElementRef, inject } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';

/**
 * Messages always go away by themselves, and at once when someone touches them. The toaster stops their clock
 * while a mouse is over them, and on a phone, where no mouse ever leaves, a touch stopped it for good.
 */
@Directive({ selector: 'hlm-toaster[appPassing]' })
export class PassingMessages {
  constructor() {
    const { nativeElement } = inject<ElementRef<HTMLElement>>(ElementRef);
    // On the way down, so that the toaster never hears of it.
    for (const type of ['pointerdown', 'mouseenter', 'mousemove']) {
      nativeElement.addEventListener(
        type,
        (event) => {
          event.stopPropagation();
          if (type === 'pointerdown') toast.dismiss();
        },
        { capture: true },
      );
    }
  }
}
