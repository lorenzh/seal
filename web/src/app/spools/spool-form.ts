import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { FormField, form, min, required } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { Seal, showError } from '../api/seal';
import type { ProfileList, Spool } from '../api/types';
import { usableNames } from '../profiles/usable';
import { BackLink } from '../ui/back-link';
import { day, grams, HEX_COLOR, modelTitle, shortName } from '../ui/format';
import { RemoveButton } from '../ui/remove-button';

const NEW = { name: '', filamentProfile: '', remainingGrams: 1000, color: '#d9dde8', note: '' };

/** Adds a spool or corrects one. */
@Component({
  selector: 'app-spool-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BackLink,
    FormField,
    HlmButton,
    HlmInput,
    HlmLabel,
    HlmNativeSelect,
    HlmNativeSelectOption,
    RemoveButton,
  ],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="pane-bar">
      <app-back-link to="/spools" label="All spools" />
      <h1 class="pane-title">{{ spool()?.name ?? 'New spool' }}</h1>
    </div>
    <form class="flex min-h-0 flex-1 flex-col" (submit)="add($event)" (change)="save()">
      <div class="scroll-area grid content-start gap-4 p-4">
        <div class="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5">
          <label hlmLabel for="name">Name on the label</label>
          <label hlmLabel for="color">Color</label>
          <input hlmInput id="name" autocomplete="off" [formField]="fields.name" />
          <input hlmInput id="color" type="color" class="w-16 p-1" [formField]="fields.color" />
        </div>
        <div class="grid gap-1.5">
          <label hlmLabel for="grams">Grams left, without the spool itself</label>
          <input hlmInput id="grams" type="number" inputmode="decimal" step="any" [formField]="fields.remainingGrams" />
        </div>
        <div class="grid gap-1.5">
          <label hlmLabel for="profile">Filament profile</label>
          <hlm-native-select
            selectId="profile"
            [value]="fields.filamentProfile().value()"
            (valueChange)="fields.filamentProfile().value.set($event ?? '')"
          >
            <option hlmNativeSelectOption value="" disabled>Choose one</option>
            @for (name of profileNames(); track name) {
              <option hlmNativeSelectOption [value]="name" [selected]="name === fields.filamentProfile().value()">
                {{ short(name) }}
              </option>
            }
          </hlm-native-select>
        </div>
        <div class="grid gap-1.5">
          <label hlmLabel for="note">Note</label>
          <textarea hlmInput id="note" rows="3" class="h-auto! py-2" [formField]="fields.note"></textarea>
        </div>

        @if (spool() && !fields().valid()) {
          <p role="alert" class="text-destructive">Not saved. A spool needs a name, a weight and a profile.</p>
        }

        @if (prints().length) {
          <section class="border-t pt-4">
            <h2 class="mb-2">Used by</h2>
            <dl class="grid grid-cols-[1fr_auto] gap-x-3 gap-y-2">
              @for (print of prints(); track $index) {
                <dt class="truncate text-muted-foreground">{{ print.title }}, {{ print.day }}</dt>
                <dd class="tabular-nums">{{ print.grams }}</dd>
              }
            </dl>
          </section>
        }
      </div>
      @if (!spool()) {
        <div class="grid border-t p-3 lg:p-4">
          <button hlmBtn type="submit" [disabled]="!fields().valid() || adding()">Add spool</button>
        </div>
      }
    </form>
    @if (spool(); as spool) {
      <app-remove-button
        class="px-3 pb-3 lg:px-4"
        label="Delete spool"
        [title]="'Delete ' + spool.name + ' and the list of its prints? The jobs stay.'"
        [run]="remove"
      />
    }
  `,
})
export class SpoolForm {
  readonly id = input<string>();

  private readonly seal = inject(Seal);
  private readonly router = inject(Router);
  protected readonly short = shortName;
  protected readonly adding = signal(false);

  protected readonly spool = computed(() =>
    this.seal.spools().find((spool) => spool.id === this.id()),
  );
  private readonly saved = computed(() => valuesOf(this.spool()), { equal: sameValues });
  /** Starts again for another spool. When this one changed on the server, it keeps what is being edited. */
  private readonly model = linkedSignal<{ id?: string; saved: typeof NEW }, typeof NEW>({
    source: () => ({ id: this.spool()?.id, saved: this.saved() }),
    computation: ({ id, saved }, previous) =>
      previous && previous.source.id === id
        ? { ...saved, ...editsOf(previous.value, previous.source.saved) }
        : { ...saved },
  });
  protected readonly fields = form(this.model, (path) => {
    required(path.name);
    required(path.filamentProfile);
    required(path.remainingGrams);
    min(path.remainingGrams, 0);
  });
  private readonly profiles = httpResource<ProfileList>(() => {
    const printer = this.seal.printers().map(({ profile }) => profile);
    return { url: '/api/profiles/filament', params: { printer } };
  });
  protected readonly profileNames = computed(() => {
    const names = this.profiles.hasValue() ? usableNames(this.profiles.value()) : [];
    const current = this.saved().filamentProfile;
    return current && !names.includes(current) ? [current, ...names] : names;
  });

  protected readonly prints = computed(() => {
    const jobs = new Map(this.seal.jobs().map((job) => [job.id, modelTitle(job.modelName)]));
    return (this.spool()?.prints ?? [])
      .map((print) => ({
        title: jobs.get(print.jobId) ?? 'Older job',
        day: day(print.startedAt),
        grams: grams(print.grams),
      }))
      .reverse();
  });

  constructor() {
    // Someone may go back while a field is still in use.
    inject(DestroyRef).onDestroy(() => this.save());
  }

  protected readonly remove = async (): Promise<void> => {
    await this.seal.removeSpool(this.id() ?? '');
    await this.router.navigate(['/spools']);
  };

  protected async add(event: Event): Promise<void> {
    event.preventDefault();
    if (this.spool()) return this.save();
    if (!this.fields().valid()) return;
    this.adding.set(true);
    try {
      const spool = await this.seal.addSpool(this.model());
      await this.router.navigate(['/spools', spool.id], { replaceUrl: true });
    } catch (error) {
      showError(error);
    } finally {
      this.adding.set(false);
    }
  }

  /** Saves a spool that exists already, as soon as someone leaves a field. */
  protected async save(): Promise<void> {
    const id = this.spool()?.id;
    // Only what was edited: a print may have changed the weight in the meantime.
    const edits = editsOf(this.model(), this.saved());
    if (!id || !this.fields().valid() || !Object.keys(edits).length) return;
    if (await this.seal.save(() => this.seal.changeSpool(id, edits))) return;
    if (this.spool()?.id === id) this.model.set({ ...this.saved() });
  }
}

function editsOf(now: typeof NEW, before: typeof NEW): Partial<typeof NEW> {
  const edited = Object.entries(now).filter(
    ([key, value]) => value !== before[key as keyof typeof NEW],
  );
  return Object.fromEntries(edited);
}

function valuesOf(spool: Spool | undefined): typeof NEW {
  if (!spool) return NEW;
  const { name, filamentProfile, remainingGrams, color = '', note = '' } = spool;
  return {
    name,
    filamentProfile,
    remainingGrams,
    color: HEX_COLOR.test(color) ? color.toLowerCase() : NEW.color,
    note,
  };
}

function sameValues(a: typeof NEW, b: typeof NEW): boolean {
  return (Object.keys(NEW) as (keyof typeof NEW)[]).every((key) => a[key] === b[key]);
}
