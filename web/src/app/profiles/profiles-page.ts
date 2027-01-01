import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmToggleGroup, HlmToggleGroupItem } from '@spartan-ng/helm/toggle-group';
import { Seal } from '../api/seal';
import type { ProfileKind, ProfileList } from '../api/types';
import { SectionSwitch } from '../layout/section-switch';
import { shortName } from '../ui/format';

const KINDS: { kind: ProfileKind; name: string }[] = [
  { kind: 'filament', name: 'Filament' },
  { kind: 'process', name: 'Process' },
  { kind: 'machine', name: 'Printer' },
];

@Component({
  selector: 'app-profiles-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    HlmInput,
    HlmToggleGroup,
    HlmToggleGroupItem,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    SectionSwitch,
  ],
  host: { class: 'flex min-h-0 flex-1' },
  template: `
    <section class="pane w-full lg:w-72 lg:flex-none lg:border-r" [class.max-lg:hidden]="open()">
      <div class="pane-bar">
        <app-section-switch section="material" />
        <h1 class="pane-title max-lg:sr-only">Profiles</h1>
      </div>
      <div class="grid gap-2 p-3 pb-1">
        <div
          hlmToggleGroup
          type="single"
          [nullable]="false"
          [value]="kind()"
          (valueChange)="kind.set($any($event))"
          aria-label="Kind of profile"
          class="grid w-full grid-cols-[repeat(auto-fit,minmax(5rem,1fr))] switch-frame"
        >
          @for (option of kinds; track option.kind) {
            <button hlmToggleGroupItem class="switch-item" [value]="option.kind">{{ option.name }}</button>
          }
        </div>
        <input
          hlmInput
          #field
          type="search"
          placeholder="Search"
          aria-label="Search profiles"
          [value]="search()"
          (input)="search.set(field.value)"
        />
      </div>
      <div class="scroll-area p-2 pt-0">
        @for (group of groups(); track group.title) {
          <h2 class="px-3 pt-4 pb-1 text-sm font-normal text-muted-foreground">{{ group.title }}</h2>
          <ul>
            @for (profile of group.profiles; track profile.name) {
              <li>
                <a
                  class="row min-h-11! grid-cols-[1fr]! lg:min-h-10!"
                  [routerLink]="['/profiles', kind(), profile.name]"
                  routerLinkActive
                  ariaCurrentWhenActive="page"
                >
                  <span class="truncate" [class.font-medium]="profile.source === 'user'">{{
                    short(profile.name)
                  }}</span>
                  @if (profile.problem; as problem) {
                    <span class="text-sm text-destructive wrap-anywhere">{{ problem }}</span>
                  } @else if (profile.inherits; as parent) {
                    <span class="truncate text-sm text-muted-foreground">Based on {{ short(parent) }}</span>
                  }
                </a>
              </li>
            }
          </ul>
        } @empty {
          <p class="px-3 py-8 text-center text-muted-foreground">
            {{ list.isLoading() ? 'Loading' : 'Nothing found' }}
          </p>
        }
        @if (hidden(); as count) {
          <p class="px-3 py-3 text-sm text-muted-foreground">{{ count }} more. Search to find them.</p>
        }
      </div>
    </section>
    <section class="pane flex-1" [class.max-lg:hidden]="!open()">
      <router-outlet (activate)="open.set(true)" (deactivate)="open.set(false); list.reload()" />
      @if (!open()) {
        <p class="m-auto text-muted-foreground">Choose a profile.</p>
      }
    </section>
  `,
})
export class ProfilesPage {
  private readonly seal = inject(Seal);
  protected readonly kinds = KINDS;
  protected readonly short = shortName;
  protected readonly open = signal(false);
  protected readonly kind = signal<ProfileKind>('filament');
  protected readonly search = signal('');

  protected readonly list = httpResource<ProfileList>(() => {
    // What fits one of the printers.
    const printer = this.seal.printers().map(({ profile }) => profile);
    return {
      url: `/api/profiles/${this.kind()}`,
      params: {
        ...(this.search() && { search: this.search() }),
        ...(printer.length && this.kind() !== 'machine' && { printer }),
      },
    };
  });
  private readonly shown = linkedSignal<ProfileList | undefined, ProfileList>({
    source: () => (this.list.hasValue() ? this.list.value() : undefined),
    computation: (list, previous) => list ?? previous?.value ?? { total: 0, profiles: [] },
  });
  protected readonly groups = computed(() => {
    const { profiles } = this.shown();
    return [
      { title: 'Yours', profiles: profiles.filter((profile) => profile.source === 'user') },
      { title: 'From Orca', profiles: profiles.filter((profile) => profile.source === 'system') },
    ].filter((group) => group.profiles.length > 0);
  });
  protected readonly hidden = computed(() => this.shown().total - this.shown().profiles.length);
}
