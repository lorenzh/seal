import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideUndo2 } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { Slicer, showError } from '../api/slicer';
import type { Commit, Profile, ProfileKind, SettingValue } from '../api/types';
import { BackLink } from '../ui/back-link';
import { day, shortName } from '../ui/format';
import { RemoveButton } from '../ui/remove-button';
import { asText, asValue, editable, settingName, settingUnit } from './settings';

/** The text of an edited setting, or null to go back to the inherited value. */
type Edits = Record<string, string | null>;

/** One profile: what it changes compared to its parent, and who changed it when. */
@Component({
  selector: 'app-profile-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLink, HlmButton, HlmInput, HlmLabel, NgIcon, RemoveButton, RouterLink],
  providers: [provideIcons({ lucideUndo2 })],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="pane-bar">
      <app-back-link to="/profiles" label="All profiles" />
      <h1 class="pane-title">{{ short(name()) }}</h1>
      @if (kind() === 'filament' && profile()?.source === 'user') {
        <a hlmBtn [routerLink]="['/profiles', 'filament', name(), 'calibration']">Calibrate</a>
      }
    </div>

    @if (profile(); as profile) {
      <div class="scroll-area flex flex-col xl:flex-row xl:overflow-hidden">
        <div class="xl:min-w-0 xl:flex-1 xl:overflow-y-auto">
          @if (profile.inherits; as parent) {
            <p class="border-b px-4 py-3 text-muted-foreground">
              Based on {{ short(parent) }}. Only what differs is listed.
            </p>
          } @else {
            <p class="border-b px-4 py-3 text-muted-foreground">
              This profile comes with Orca and stays as it is. Change a setting to make your own.
            </p>
          }
          <ul>
            @for (row of rows(); track row.key) {
              <li class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 sm:grid sm:grid-cols-[minmax(0,1fr)_7rem_auto]">
                <label [for]="'s-' + row.key" class="min-w-0 flex-1 basis-28">
                  <span class="block break-words">{{ row.name }}</span>
                  <span class="block truncate text-sm text-muted-foreground sm:hidden">{{ row.base }}</span>
                </label>
                <span class="truncate text-right text-muted-foreground tabular-nums max-sm:hidden" [title]="row.base">{{ row.base }}</span>
                @if (row.editable) {
                  <span class="flex max-w-full flex-wrap items-center gap-1">
                    <input
                      hlmInput
                      #field
                      class="w-28 tabular-nums"
                      autocomplete="off"
                      [id]="'s-' + row.key"
                      [value]="row.text"
                      (input)="edit(row.key, field.value)"
                    />
                    <span class="w-10 truncate text-sm text-muted-foreground">{{ row.unit }}</span>
                    <button hlmBtn variant="ghost" size="icon" [attr.aria-label]="'Use the inherited value for ' + row.name" (click)="edit(row.key, null)">
                      <ng-icon name="lucideUndo2" />
                    </button>
                  </span>
                } @else {
                  <span class="max-w-40 truncate text-muted-foreground" [title]="row.text">{{ row.text }}</span>
                }
              </li>
            }
          </ul>
          <div class="grid gap-1.5 p-4 sm:max-w-md">
            <label hlmLabel for="add">Change another setting</label>
            <input hlmInput #add id="add" list="settings" autocomplete="off" placeholder="Search settings" (input)="addSetting(add)" />
            <datalist id="settings">
              @for (option of others(); track option.key) {
                <option [value]="option.label"></option>
              }
            </datalist>
          </div>
        </div>

        <div class="flex flex-col xl:w-76 xl:flex-none xl:overflow-y-auto xl:border-l">
          @if (editCount()) {
            <form class="grid gap-3 border-b p-4 max-xl:border-t" (submit)="save($event)">
              @if (profile.source === 'system') {
                <div class="grid gap-1.5">
                  <label hlmLabel for="new-name">Name of your profile</label>
                  <input hlmInput #newName id="new-name" autocomplete="off" [value]="nameForNew()" (input)="nameForNew.set(newName.value)" />
                </div>
              }
              <div class="grid gap-1.5">
                <label hlmLabel for="reason">Why did you change it?</label>
                <input hlmInput #why id="reason" autocomplete="off" [value]="reason()" (input)="reason.set(why.value)" />
              </div>
              <div class="grid grid-cols-2 gap-2">
                <button hlmBtn type="button" variant="outline" (click)="discard()">Discard</button>
                <button hlmBtn type="submit" [disabled]="!canSave()">{{ saving() ? 'Saving' : 'Save' }}</button>
              </div>
            </form>
          }
          @if (commits().length) {
            <section class="p-4">
              <h2 class="mb-3">History</h2>
              <ol class="grid gap-3">
                @for (commit of commits(); track commit.revision) {
                  <li class="border-t pt-3 first:border-0 first:pt-0">
                    <p class="break-words">{{ commit.reason }}</p>
                    <p class="text-sm text-muted-foreground">
                      {{ date(commit.date) }}, <span class="font-mono">{{ commit.revision.slice(0, 7) }}</span>
                    </p>
                  </li>
                }
              </ol>
            </section>
          }
          @if (profile.source === 'user') {
            <app-remove-button
              class="p-4 pt-0"
              label="Delete profile"
              [title]="'Delete ' + profile.name + '? Jobs that used it stay as they are.'"
              [run]="remove"
            />
          }
        </div>
      </div>
    } @else {
      <p class="m-auto p-4 text-muted-foreground">
        {{ resource.isLoading() ? 'Loading' : 'This profile could not be read.' }}
      </p>
    }
  `,
})
export class ProfileEditor {
  readonly kind = input.required<ProfileKind>();
  readonly name = input.required<string>();

  private readonly slicer = inject(Slicer);
  private readonly router = inject(Router);
  protected readonly short = shortName;
  protected readonly date = day;

  private readonly url = computed(
    () => `/api/profiles/${this.kind()}/${encodeURIComponent(this.name())}`,
  );
  protected readonly resource = httpResource<Profile>(() => this.url());
  protected readonly profile = computed(() =>
    this.resource.hasValue() ? this.resource.value() : undefined,
  );
  private readonly parent = httpResource<Profile>(() => {
    const parent = this.profile()?.inherits;
    return parent ? `/api/profiles/${this.kind()}/${encodeURIComponent(parent)}` : undefined;
  });
  private readonly history = httpResource<Commit[]>(() => `${this.url()}/history`);
  protected readonly commits = computed(() =>
    this.history.hasValue() ? this.history.value() : [],
  );

  /** For a profile of Orca this is the profile itself: a new one would inherit from it. */
  private readonly base = computed<Record<string, SettingValue>>(() => {
    const profile = this.profile();
    if (!profile?.inherits) return profile?.settings ?? {};
    return this.parent.hasValue() ? this.parent.value().settings : {};
  });

  private readonly edits = linkedSignal<string, Edits>({
    source: this.url,
    computation: () => ({}),
  });
  protected readonly nameForNew = linkedSignal(() => `My ${shortName(this.name())}`);
  protected readonly reason = linkedSignal({ source: this.url, computation: () => '' });
  protected readonly saving = signal(false);
  protected readonly editCount = computed(() => Object.keys(this.edits()).length);
  protected readonly canSave = computed(
    () => !!this.reason().trim() && !!this.nameForNew().trim() && !this.saving(),
  );

  protected readonly rows = computed(() => {
    const [own, edits, base] = [this.profile()?.ownSettings ?? {}, this.edits(), this.base()];
    const keys = new Set([...Object.keys(own), ...Object.keys(edits)]);
    return [...keys]
      .filter((key) => edits[key] !== null)
      .map((key) => ({
        key,
        name: settingName(key),
        unit: settingUnit(key),
        base: asText(base[key]),
        text: edits[key] ?? asText(own[key]),
        editable: editable(own[key] ?? base[key] ?? ''),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  protected readonly others = computed(() => {
    const listed = new Set(this.rows().map((row) => row.key));
    return Object.entries(this.profile()?.settings ?? {})
      .filter(([key, value]) => !listed.has(key) && !IDENTITY.has(key) && editable(value))
      .map(([key]) => ({ key, label: `${settingName(key)} (${key})` }));
  });

  protected addSetting(field: HTMLInputElement): void {
    const option = this.others().find(({ label }) => label === field.value);
    if (!option) return;
    this.edits.update((edits) => ({
      ...edits,
      [option.key]: asText(this.base()[option.key] ?? this.profile()?.settings[option.key]),
    }));
    field.value = '';
  }

  protected edit(key: string, text: string | null): void {
    const own = this.profile()?.ownSettings[key];
    this.edits.update(({ [key]: _, ...others }) => {
      // Back to what is saved, or never saved: nothing to send.
      const unchanged = own === undefined ? text === null : text === asText(own);
      return unchanged ? others : { ...others, [key]: text };
    });
  }

  protected discard(): void {
    this.edits.set({});
    this.reason.set('');
  }

  protected readonly remove = async (): Promise<void> => {
    await this.slicer.removeProfile(this.kind(), this.name());
    await this.router.navigate(['/profiles']);
  };

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const profile = this.profile();
    if (!profile || !this.canSave()) return;
    const system = profile.source === 'system';
    const name = system ? this.nameForNew().trim() : profile.name;
    const settings = Object.fromEntries(
      Object.entries(this.edits()).map(([key, text]) => [
        key,
        text === null ? null : asValue(text, profile.ownSettings[key] ?? this.base()[key]),
      ]),
    );
    this.saving.set(true);
    try {
      const saved = await this.slicer.saveProfile(profile.kind, name, {
        settings,
        revision: profile.revision,
        reason: this.reason(),
        ...(system && { inherits: profile.name }),
      });
      toast.success('Saved');
      this.discard();
      if (system) await this.router.navigate(['/profiles', profile.kind, name]);
      else {
        this.resource.set(saved);
        this.history.reload();
      }
    } catch (error) {
      showError(error);
    } finally {
      this.saving.set(false);
    }
  }
}

/** Part of the resolved profile, but not settings. */
const IDENTITY = new Set([
  'name',
  'from',
  'filament_settings_id',
  'print_settings_id',
  'printer_settings_id',
]);
