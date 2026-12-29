import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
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
  // navigation and status move into a bar on the left.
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

      <app-now-printing class="lg:col-start-1 lg:row-start-3" />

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

      <nav
        aria-label="Main"
        class="flex justify-around pb-[max(0.25rem,env(safe-area-inset-bottom))] lg:col-start-1 lg:row-start-2 lg:flex-col lg:justify-start lg:gap-1 lg:pb-0"
      >
        @for (item of items(); track item.path) {
          <a
            [routerLink]="item.path"
            routerLinkActive="text-blue! lg:text-foreground! lg:bg-background font-medium"
            ariaCurrentWhenActive="page"
            class="grid min-w-0 flex-1 justify-items-center gap-0.5 rounded-[10px] py-1.5 text-xs text-muted-foreground outline-none focus-visible:ring-3 lg:flex lg:h-9.5 lg:flex-none lg:items-center lg:gap-2.5 lg:px-2.5 lg:text-sm"
          >
            <span class="relative flex">
              <ng-icon [name]="item.icon" class="text-[1.4rem] lg:text-lg" aria-hidden="true" />
              @if (item.waiting) {
                <span class="nav-badge absolute -top-1 left-3.5 lg:hidden" aria-hidden="true">{{
                  item.waiting
                }}</span>
              }
            </span>
            <span class="max-w-full truncate max-lg:text-[min(0.75rem,4.2vw)]">{{ item.name }}</span>
            @if (item.waiting) {
              <span class="sr-only">, {{ item.waiting }} waiting for your answer</span>
              <span class="nav-badge ml-auto hidden lg:block" aria-hidden="true">{{ item.waiting }}</span>
            } @else if (item.count) {
              <span class="ml-auto hidden text-muted-foreground tabular-nums lg:inline">{{
                item.count
              }}</span>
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

  /** The page of a request needs no hint that leads to it. */
  protected isOpen(id: string): boolean {
    const url = this.router.lastSuccessfulNavigation()?.finalUrl?.toString();
    return url === `/prints/${id}` || url === `/controls/${id}`;
  }
}
