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
import { Seal } from '../api/seal';
import { SectionSwitch } from '../layout/section-switch';
import { ColorDot } from '../ui/color-dot';
import { grams, shortName } from '../ui/format';
import { save, saved } from '../ui/saved';
import {
  COLORS,
  type ColorName,
  colorName,
  isEmpty,
  SORTS,
  type Sort,
  sortSpools,
  withColors,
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
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    SectionSwitch,
  ],
  host: { class: 'flex min-h-0 flex-1' },
  template: `
    <section class="pane flex-1" [class.max-lg:hidden]="open()">
      <div class="pane-bar">
        <app-section-switch section="material" />
        <h1 class="pane-title max-lg:sr-only">Spools</h1>
        <a hlmBtn routerLink="/spools/new">Add spool</a>
      </div>
      @if (seal.spools().length > 1) {
        <div class="flex flex-wrap items-center gap-2 border-b px-4 py-2">
          <div
            role="group"
            aria-label="Colors"
            class="flex min-w-0 flex-[1_1_18rem] max-lg:-mx-4 max-lg:overflow-x-auto max-lg:px-4 max-lg:[scrollbar-width:none] lg:flex-wrap"
          >
            @for (option of colors(); track option.name) {
              <button
                type="button"
                class="grid h-[44px] max-w-[52px] flex-[1_0_40px] place-items-center rounded-lg outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-inset"
                [attr.aria-label]="option.name"
                [attr.aria-pressed]="option.chosen"
                [title]="option.name"
                (click)="toggle(option.name)"
              >
                <app-color-dot
                  class="size-[28px]! transition-transform"
                  [class]="
                    option.chosen
                      ? 'ring-2 ring-coral ring-offset-3 ring-offset-background'
                      : chosen().size
                        ? 'scale-72'
                        : ''
                  "
                  [color]="option.dot"
                />
              </button>
            }
          </div>
          <div class="flex min-h-11 min-w-0 flex-[1_1_18rem] flex-wrap items-center gap-x-1 lg:justify-end">
            <p class="min-w-0 flex-1 px-1 text-sm text-muted-foreground lg:text-right" aria-live="polite">
              {{ summary() }}
            </p>
            @if (chosen().size) {
              <button hlmBtn variant="ghost" class="px-3 text-coral" (click)="chosenColors.set(none)">Clear</button>
            }
            <hlm-native-select
              class="w-36 max-w-full flex-none"
              selectClass="border-transparent! bg-transparent! text-muted-foreground"
              selectId="sort"
              [value]="sort()"
              (valueChange)="sort.set($any($event))"
            >
              @for (option of sorts; track option[0]) {
                <option hlmNativeSelectOption [value]="option[0]" [selected]="option[0] === sort()">{{ option[1] }}</option>
              }
            </hlm-native-select>
            <label for="sort" class="sr-only">Sort by</label>
          </div>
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
                  [class]="spool.low ? 'bg-destructive' : 'bg-slate'"
                  [style.width.%]="spool.share"
                ></span>
              </span>
            </a>
          </li>
        } @empty {
          <li class="px-3 py-8 text-center text-muted-foreground">
            {{ seal.loaded() ? 'Add the first spool to slice for it.' : 'Loading' }}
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
  protected readonly seal = inject(Seal);
  protected readonly open = signal(false);
  protected readonly sorts = Object.entries(SORTS);
  protected readonly sort = signal<Sort>(savedSort());
  protected readonly none: ReadonlySet<ColorName> = new Set();
  protected readonly chosenColors = signal(this.none);
  /** Only colors there are. */
  private readonly present = computed(() => {
    const names = new Set(this.seal.spools().map((spool) => colorName(spool.color)));
    return COLORS.filter(({ name }) => names.has(name));
  });
  /** The last spool of a color may go away while it is chosen. */
  protected readonly chosen = computed(
    () =>
      new Set(
        this.present()
          .map(({ name }) => name)
          .filter((name) => this.chosenColors().has(name)),
      ),
  );
  protected readonly colors = computed(() =>
    this.present().map((color) => ({ ...color, chosen: this.chosen().has(color.name) })),
  );
  private readonly shown = computed(() =>
    sortSpools(withColors(this.seal.spools(), this.chosen()), this.sort()),
  );
  protected readonly summary = computed(() => {
    const all = this.seal.spools().length;
    return this.chosen().size ? `${this.shown().length} of ${all} spools` : `${all} spools`;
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
    effect(() => save(SORT_KEY, this.sort()));
  }

  protected toggle(color: ColorName): void {
    const colors = new Set(this.chosen());
    if (!colors.delete(color)) colors.add(color);
    this.chosenColors.set(colors);
  }
}

function savedSort(): Sort {
  const sort = saved(SORT_KEY) ?? '';
  return sort in SORTS ? (sort as Sort) : 'name';
}
