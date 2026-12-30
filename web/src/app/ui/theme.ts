import { computed, effect, Injectable, signal } from '@angular/core';
import { save, saved } from './saved';

export const THEMES = [
  { choice: 'device', name: 'Automatic' },
  { choice: 'light', name: 'Light' },
  { choice: 'dark', name: 'Dark' },
] as const;
export type ThemeChoice = (typeof THEMES)[number]['choice'];

const KEY = 'theme';

/** Light or dark. It follows the device until the user chooses one of them here. */
@Injectable({ providedIn: 'root' })
export class Theme {
  private readonly wanted = matchMedia('(prefers-color-scheme: dark)');
  private readonly deviceDark = signal(this.wanted.matches);
  readonly choice = signal(savedChoice());
  readonly dark = computed(() =>
    this.choice() === 'device' ? this.deviceDark() : this.choice() === 'dark',
  );

  constructor() {
    this.wanted.addEventListener('change', ({ matches }) => this.deviceDark.set(matches));
    effect(() => {
      const dark = this.dark();
      document.documentElement.classList.toggle('dark', dark);
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', dark ? '#2a2220' : '#fbf3e8');
    });
  }

  choose(choice: ThemeChoice): void {
    this.choice.set(choice);
    save(KEY, choice);
  }
}

function savedChoice(): ThemeChoice {
  const before = saved(KEY);
  return THEMES.find(({ choice }) => choice === before)?.choice ?? 'device';
}
