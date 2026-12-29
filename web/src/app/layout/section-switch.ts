import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { Slicer } from '../api/slicer';
import { PAGE_NAMES, SECTIONS, type SectionName } from './sections';

/** On a phone, the title of a list that shares its place in the navigation with another one. */
@Component({
  selector: 'app-section-switch',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive],
  host: { class: 'mr-auto min-w-0 lg:hidden' },
  template: `
    <nav [attr.aria-label]="name()" class="flex flex-wrap rounded-xl border border-input bg-card p-0.5">
      @for (page of pages(); track page.path) {
        <a
          [routerLink]="page.path"
          routerLinkActive="bg-secondary font-medium"
          ariaCurrentWhenActive="page"
          class="flex min-h-10 min-w-0 items-center gap-1.5 rounded-[10px] px-3 outline-none focus-visible:ring-3"
        >
          <span class="truncate">{{ page.name }}</span>
          @if (page.waiting) {
            <span class="nav-badge" aria-hidden="true">{{ page.waiting }}</span>
            <span class="sr-only">, {{ page.waiting }} waiting for your answer</span>
          }
        </a>
      }
    </nav>
  `,
})
export class SectionSwitch {
  readonly section = input.required<SectionName>();
  private readonly slicer = inject(Slicer);
  protected readonly name = computed(() => SECTIONS[this.section()].name);
  protected readonly pages = computed(() =>
    SECTIONS[this.section()].pages.map((page) => ({
      path: `/${page}`,
      name: PAGE_NAMES[page],
      waiting: page === 'jobs' ? this.slicer.waitingPrints().length : 0,
    })),
  );
}
