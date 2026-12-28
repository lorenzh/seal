import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { HlmToggleGroup, HlmToggleGroupItem } from '@spartan-ng/helm/toggle-group';
import { Slicer } from '../api/slicer';
import { ColorDot } from '../ui/color-dot';
import { grams, shortName } from '../ui/format';
import {
  COLORS,
  type ColorName,
  colorName,
  isEmpty,
  SORTS,
  type Sort,
  sortSpools,
} from './sorting';

const FULL_SPOOL_GRAMS = 1000;
const LOW_GRAMS = 100;
const SORT_KEY = 'spools.sort';

@Component({
  selector: 'app-spools-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ColorDot,
    HlmButton,
    HlmNativeSelect,
    HlmNativeSelectOption,
    HlmToggleGroup,
    HlmToggleGroupItem,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
  ],
  host: { class: 'flex min-h-0 flex-1' },
  template: `
    <section class="pane flex-1" [class.max-lg:hidden]="open()">
      <div class="pane-bar">
        <h1 class="pane-title">Spools</h1>
        <a hlmBtn routerLink="/spools/new">Add spool</a>
      </div>
      @if (slicer.spools().length > 1) {
        <div class="flex flex-wrap items-center gap-2 border-b px-4 py-2">
          <div
            hlmToggleGroup
            type="single"
            [nullable]="false"
            [value]="color()"
            (valueChange)="chosenColor.set($any($event))"
            aria-label="Color"
            class="flex w-full min-w-0 flex-1 basis-64 gap-1 overflow-x-auto p-0.5 lg:flex-wrap"
          >
            <button hlmToggleGroupItem class="flex-none rounded-lg! px-3!" value="all">All</button>
            @for (option of colors(); track option.name) {
              <button hlmToggleGroupItem class="flex-none gap-1.5 rounded-lg! px-2.5!" [value]="option.name">
                <app-color-dot [color]="option.dot" />{{ option.name }}
              </button>
            }
          </div>
          <label class="flex flex-none flex-wrap items-center gap-2 max-sm:w-full">
            <span class="text-sm text-muted-foreground">Sort by</span>
            <hlm-native-select class="flex-[1_1_8rem]" selectId="sort" [value]="sort()" (valueChange)="sort.set($any($event))">
              @for (option of sorts; track option[0]) {
                <option hlmNativeSelectOption [value]="option[0]" [selected]="option[0] === sort()">{{ option[1] }}</option>
              }
            </hlm-native-select>
          </label>
        </div>
      }
      <ul class="scroll-area p-2">
        @for (spool of spools(); track spool.id) {
          @if (spool.firstEmpty) {
            <li class="px-3 pt-4 pb-1 text-sm text-muted-foreground"><h2>Empty</h2></li>
          }
          <li>
            <a class="row" [routerLink]="['/spools', spool.id]" routerLinkActive ariaCurrentWhenActive="page">
              <app-color-dot class="row-span-2" [color]="spool.color" />
              <span class="truncate font-medium">{{ spool.name }}</span>
              <span class="text-right tabular-nums">{{ spool.left }}</span>
              <span class="col-start-2 truncate text-sm text-muted-foreground">{{ spool.profile }}</span>
              <span class="h-1.5 w-20 overflow-hidden rounded-full bg-border lg:w-32" aria-hidden="true">
                <span
                  class="block h-full rounded-full"
                  [class]="spool.low ? 'bg-destructive' : 'bg-blue'"
                  [style.width.%]="spool.share"
                ></span>
              </span>
            </a>
          </li>
        } @empty {
          <li class="px-3 py-8 text-center text-muted-foreground">
            {{ slicer.loaded() ? 'Add the first spool to slice for it.' : 'Loading' }}
          </li>
        }
      </ul>
    </section>
    <section class="pane w-full lg:w-88 lg:flex-none lg:border-l" [class.hidden]="!open()">
      <router-outlet (activate)="open.set(true)" (deactivate)="open.set(false)" />
    </section>
  `,
})
export class SpoolsPage {
  protected readonly slicer = inject(Slicer);
  protected readonly open = signal(false);
  protected readonly sorts = Object.entries(SORTS);
  protected readonly sort = signal<Sort>(savedSort());
  protected readonly chosenColor = signal<ColorName | 'all'>('all');
  /** Only colors there are. */
  protected readonly colors = computed(() => {
    const names = new Set(this.slicer.spools().map((spool) => colorName(spool.color)));
    return COLORS.filter(({ name }) => names.has(name));
  });
  /** The last spool of a color may go away while it is chosen. */
  protected readonly color = computed(() => {
    const chosen = this.chosenColor();
    return this.colors().some(({ name }) => name === chosen) ? chosen : 'all';
  });
  private readonly shown = computed(() => {
    const color = this.color();
    const spools = this.slicer.spools();
    return sortSpools(
      color === 'all' ? spools : spools.filter((spool) => colorName(spool.color) === color),
      this.sort(),
    );
  });
  protected readonly spools = computed(() => {
    const firstEmpty = this.shown().find(isEmpty)?.id;
    return this.shown().map(({ id, name, color, filamentProfile, remainingGrams }) => ({
      id,
      firstEmpty: id === firstEmpty,
      name,
      color,
      profile: shortName(filamentProfile),
      left: grams(remainingGrams),
      share: Math.min(100, (remainingGrams / FULL_SPOOL_GRAMS) * 100),
      low: remainingGrams < LOW_GRAMS,
    }));
  });

  constructor() {
    effect(() => {
      try {
        localStorage.setItem(SORT_KEY, this.sort());
      } catch {
        // Private windows may not store anything. The order then lasts as long as the page.
      }
    });
  }
}

function savedSort(): Sort {
  try {
    const saved = localStorage.getItem(SORT_KEY) ?? '';
    if (saved in SORTS) return saved as Sort;
  } catch {
    // See above.
  }
  return 'name';
}
