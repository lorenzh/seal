import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBox,
  lucideDisc3,
  lucideFolder,
  lucideSlidersHorizontal,
  lucideUserRound,
} from '@ng-icons/lucide';
import { Slicer } from '../api/slicer';
import { printer3d } from '../ui/printer-icon';
import { NowPrinting } from './now-printing';
import { pageOf, SECTIONS } from './sections';

/** The frame around every page once someone is signed in. */
@Component({
  selector: 'app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, NowPrinting, RouterLink, RouterLinkActive, RouterOutlet],
  providers: [
    provideIcons({
      lucideBox,
      lucideDisc3,
      lucideFolder,
      lucideSlidersHorizontal,
      lucideUserRound,
      printer3d,
    }),
  ],
  // The phone comes first: status on top, the page, navigation in reach of the thumb. With more room
  // navigation and status move into a bar on the left, which also has a place for every page.
  template: `
    <div
      class="grid h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] gap-2 px-2 pt-[max(0.5rem,env(safe-area-inset-top))] lg:grid-cols-[13rem_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)_auto] lg:pb-2"
    >
      <a
        routerLink="/jobs"
        class="hidden items-center gap-2.5 rounded-lg px-2.5 pt-3 pb-2 text-base font-semibold outline-none focus-visible:ring-3 lg:flex"
      >
        <img src="favicon.svg" alt="" class="size-5" />slicer
      </a>

      <div class="flex gap-2 lg:contents">
        <app-now-printing class="block min-w-0 flex-1 lg:col-start-1 lg:row-start-3" />
        <a
          routerLink="/account"
          routerLinkActive="text-blue!"
          ariaCurrentWhenActive="page"
          aria-label="Account"
          class="grid min-h-14 w-14 flex-none place-items-center rounded-2xl bg-background text-muted-foreground outline-none focus-visible:ring-3 lg:hidden"
        >
          <ng-icon name="lucideUserRound" class="text-[1.4rem]" aria-hidden="true" />
        </a>
      </div>

      <main
        class="flex min-h-0 flex-col overflow-hidden rounded-2xl bg-background lg:col-start-2 lg:row-span-3 lg:row-start-1"
      >
        @if (slicer.unreachable()) {
          <p role="alert" class="border-b px-4 py-2 text-destructive">
            The server cannot be reached. This page keeps trying.
          </p>
        }
        @for (asked of slicer.waitingPrints(); track asked.id) {
          @if (!isOpen(asked.id)) {
            <a
              [routerLink]="['/prints', asked.id]"
              class="flex min-h-11 flex-wrap items-center gap-x-3 border-b bg-muted px-4 py-2 outline-none focus-visible:ring-3 focus-visible:ring-inset"
            >
              <span class="min-w-0 flex-1 basis-40 wrap-anywhere">
                {{ asked.agent }} wants to print {{ asked.title }}
              </span>
              <span class="font-medium text-blue">Answer</span>
            </a>
          }
        }
        @for (asked of slicer.waitingControls(); track asked.id) {
          @if (!isOpen(asked.id)) {
            <a
              [routerLink]="['/controls', asked.id]"
              class="flex min-h-11 flex-wrap items-center gap-x-3 border-b bg-muted px-4 py-2 outline-none focus-visible:ring-3 focus-visible:ring-inset"
            >
              <span class="min-w-0 flex-1 basis-40 wrap-anywhere">
                {{ asked.agent }} asks: {{ asked.title }}
              </span>
              <span class="font-medium text-blue">Answer</span>
            </a>
          }
        }
        <router-outlet />
      </main>

      <nav aria-label="Main" class="flex justify-around pb-[max(0.25rem,env(safe-area-inset-bottom))] lg:hidden">
        @for (section of sections(); track section.name) {
          <a
            [routerLink]="section.path"
            [attr.aria-current]="section.current ? 'true' : null"
            [class]="section.current ? 'font-medium text-blue' : 'text-muted-foreground'"
            class="grid min-w-0 flex-1 justify-items-center gap-0.5 rounded-[10px] py-1.5 text-xs outline-none focus-visible:ring-3"
          >
            <span class="relative flex">
              <ng-icon [name]="section.icon" class="text-[1.4rem]" aria-hidden="true" />
              @if (section.waiting) {
                <span class="nav-badge absolute -top-1 left-3.5" aria-hidden="true">{{ section.waiting }}</span>
              }
            </span>
            <span class="max-w-full truncate">{{ section.name }}</span>
            @if (section.waiting) {
              <span class="sr-only">, {{ section.waiting }} waiting for your answer</span>
            }
          </a>
        }
      </nav>

      <nav aria-label="Main" class="col-start-1 row-start-2 hidden flex-col gap-1 lg:flex">
        @for (item of items(); track item.path) {
          <a
            [routerLink]="item.path"
            routerLinkActive="bg-background font-medium text-foreground!"
            ariaCurrentWhenActive="page"
            class="flex h-9.5 flex-none items-center gap-2.5 rounded-[10px] px-2.5 text-muted-foreground outline-none focus-visible:ring-3"
          >
            <ng-icon [name]="item.icon" class="text-lg" aria-hidden="true" />
            <span class="truncate">{{ item.name }}</span>
            @if (item.waiting) {
              <span class="sr-only">, {{ item.waiting }} waiting for your answer</span>
              <span class="nav-badge ml-auto" aria-hidden="true">{{ item.waiting }}</span>
            } @else if (item.count) {
              <span class="ml-auto text-muted-foreground tabular-nums">{{ item.count }}</span>
            }
          </a>
        }
      </nav>
    </div>
  `,
})
export class Shell {
  protected readonly slicer = inject(Slicer);
  private readonly router = inject(Router);
  protected readonly items = computed(() => [
    {
      path: '/jobs',
      name: 'Jobs',
      icon: 'lucideBox',
      count: this.slicer.jobs().length,
      /** Prints that agents ask for. */
      waiting: this.slicer.waitingPrints().length,
    },
    {
      path: '/files',
      name: 'Files',
      icon: 'lucideFolder',
      count: this.slicer.library().files.length,
      waiting: 0,
    },
    {
      path: '/printer',
      name: 'Printers',
      icon: 'printer3d',
      count: 0,
      waiting: this.slicer.waitingControls().length,
    },
    {
      path: '/spools',
      name: 'Spools',
      icon: 'lucideDisc3',
      count: this.slicer.spools().length,
      waiting: 0,
    },
    { path: '/profiles', name: 'Profiles', icon: 'lucideSlidersHorizontal', count: 0, waiting: 0 },
    { path: '/account', name: 'Account', icon: 'lucideUserRound', count: 0, waiting: 0 },
  ]);

  private readonly url = computed(
    () => this.router.lastSuccessfulNavigation()?.finalUrl?.toString() ?? '',
  );
  /** Where each section leads: the list that was open there last. */
  private readonly lastPages = linkedSignal<string, Record<string, string>>({
    source: () => pageOf(this.url()),
    computation: (page, previous) => {
      const section = Object.values(SECTIONS).find(({ pages }) => pages.some((p) => p === page));
      return { ...previous?.value, ...(section && { [section.name]: page }) };
    },
  });
  protected readonly sections = computed(() => {
    const waiting: Record<string, number> = {
      Parts: this.slicer.waitingPrints().length,
      Printers: this.slicer.waitingControls().length,
    };
    return Object.values(SECTIONS).map(({ name, icon, pages }) => ({
      ...{ name, icon, waiting: waiting[name] ?? 0 },
      path: `/${this.lastPages()[name] ?? pages[0]}`,
      current: pages.some((page) => page === pageOf(this.url())),
    }));
  });

  /** The page of a request needs no hint that leads to it. */
  protected isOpen(id: string): boolean {
    return [`/prints/${id}`, `/controls/${id}`].includes(this.url());
  }
}
