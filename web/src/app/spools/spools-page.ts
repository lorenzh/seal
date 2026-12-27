import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { Slicer } from '../api/slicer';
import { ColorDot } from '../ui/color-dot';
import { grams, shortName } from '../ui/format';

const FULL_SPOOL_GRAMS = 1000;
const LOW_GRAMS = 100;

@Component({
  selector: 'app-spools-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ColorDot, HlmButton, RouterLink, RouterLinkActive, RouterOutlet],
  host: { class: 'flex min-h-0 flex-1' },
  template: `
    <section class="pane flex-1" [class.max-lg:hidden]="open()">
      <div class="pane-bar">
        <h1 class="pane-title">Spools</h1>
        <a hlmBtn routerLink="/spools/new">Add spool</a>
      </div>
      <ul class="scroll-area p-2">
        @for (spool of spools(); track spool.id) {
          <li>
            <a class="row" [routerLink]="['/spools', spool.id]" routerLinkActive ariaCurrentWhenActive="page">
              <app-color-dot [color]="spool.color" />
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
  protected readonly spools = computed(() =>
    this.slicer.spools().map(({ id, name, color, filamentProfile, remainingGrams }) => ({
      id,
      name,
      color,
      profile: shortName(filamentProfile),
      left: grams(remainingGrams),
      share: Math.min(100, (remainingGrams / FULL_SPOOL_GRAMS) * 100),
      low: remainingGrams < LOW_GRAMS,
    })),
  );
}
