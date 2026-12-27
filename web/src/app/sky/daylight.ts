import { computed, DestroyRef, effect, Injectable, inject, signal } from '@angular/core';
import { isNight, skyHour } from './sky-colors';

/** The time of day. Light and dark follow the sun, there is no other switch. */
@Injectable({ providedIn: 'root' })
export class Daylight {
  readonly now = signal(new Date());
  readonly hour = computed(() => skyHour(this.now()));
  readonly night = computed(() => isNight(this.hour()));

  constructor() {
    const tick = () => this.now.set(new Date());
    const timer = setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    });
    effect(() => {
      const night = this.night();
      document.documentElement.classList.toggle('dark', night);
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', night ? '#1b2147' : '#eef3ff');
    });
  }
}
