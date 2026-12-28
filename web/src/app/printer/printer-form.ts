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
import { FormField, form, maxLength, required } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { type Question, QuestionForm } from '../account/question-form';
import { errorText, Slicer, showError } from '../api/slicer';
import { PLATES, type PrinterDetails, type ProfileList } from '../api/types';
import { BackLink } from '../ui/back-link';
import { STATES } from './states';

const NEW: PrinterDetails = {
  name: '',
  host: '',
  profile: 'Creality Ender-3 V3 KE 0.4 nozzle',
  plate: 'Textured PEI Plate',
};

/** Adds a printer, or changes and removes one. */
@Component({
  selector: 'app-printer-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BackLink,
    FormField,
    HlmButton,
    HlmInput,
    HlmLabel,
    HlmNativeSelect,
    HlmNativeSelectOption,
    QuestionForm,
  ],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="pane-bar">
      <app-back-link class="lg:block!" to="/printer" label="All printers" />
      <h1 class="pane-title">{{ name() ?? 'New printer' }}</h1>
    </div>
    <div class="scroll-area">
      @if (missing(); as text) {
        <p role="alert" class="p-4 text-destructive">{{ text }}</p>
      } @else {
        <div class="mx-auto grid max-w-md grid-cols-[minmax(0,1fr)] gap-6 px-4 py-5">
          <form class="grid grid-cols-[minmax(0,1fr)] gap-4" (submit)="save($event)">
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <label hlmLabel for="printer-name">Name</label>
              <input hlmInput id="printer-name" autocomplete="off" [formField]="fields.name" />
            </div>
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <label hlmLabel for="host">Address in your network</label>
              <input
                hlmInput
                id="host"
                autocomplete="off"
                autocapitalize="none"
                spellcheck="false"
                placeholder="192.0.2.20"
                aria-describedby="host-help"
                [formField]="fields.host"
              />
              <p id="host-help" class="text-sm text-muted-foreground">
                The printer shows it in its network settings. Give it a fixed one in your router.
              </p>
              <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
                <button
                  hlmBtn
                  type="button"
                  variant="outline"
                  [class]="wrapping"
                  [disabled]="!host() || testing()"
                  (click)="test()"
                >
                  {{ testing() ? 'Looking' : 'Test connection' }}
                </button>
                @if (found(); as found) {
                  <p
                    role="status"
                    class="min-w-0 flex-1 basis-40 wrap-anywhere"
                    [class.text-destructive]="!found.ok"
                  >
                    {{ found.text }}
                  </p>
                }
              </div>
            </div>
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <label hlmLabel for="machine">Machine profile</label>
              <hlm-native-select
                selectId="machine"
                [value]="model().profile"
                (valueChange)="fields.profile().value.set($event ?? '')"
              >
                @for (option of machines(); track option) {
                  <option hlmNativeSelectOption [value]="option" [selected]="option === model().profile">
                    {{ option }}
                  </option>
                }
              </hlm-native-select>
              <p class="text-sm text-muted-foreground">
                Only the Ender-3 V3 KE with its own firmware works so far.
              </p>
            </div>
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <label hlmLabel for="build-plate">Build plate on the printer</label>
              <hlm-native-select
                selectId="build-plate"
                [value]="model().plate"
                (valueChange)="fields.plate().value.set($any($event))"
              >
                @for (option of plates; track option) {
                  <option hlmNativeSelectOption [value]="option" [selected]="option === model().plate">
                    {{ option }}
                  </option>
                }
              </hlm-native-select>
            </div>
            <button
              hlmBtn
              type="submit"
              [class]="wrapping"
              [disabled]="!changed() || !fields().valid() || saving()"
            >
              {{ name() ? 'Save' : 'Add printer' }}
            </button>
          </form>
          @if (name()) {
            @if (removing()) {
              <app-question-form [question]="removal()" (closed)="removing.set(false)" />
            } @else {
              <button hlmBtn variant="ghost" class="text-destructive" [class]="wrapping" (click)="removing.set(true)">
                Remove printer
              </button>
            }
          }
        </div>
      }
    </div>
  `,
})
export class PrinterForm {
  /** Set to change a printer. */
  readonly name = input<string>();

  private readonly slicer = inject(Slicer);
  private readonly router = inject(Router);
  protected readonly plates = PLATES;
  protected readonly wrapping = 'h-auto min-h-11 max-w-full whitespace-normal lg:min-h-9';
  protected readonly saving = signal(false);
  protected readonly testing = signal(false);
  protected readonly removing = signal(false);

  private readonly printer = httpResource<PrinterDetails>(() => {
    const name = this.name();
    return name === undefined ? undefined : `/api/printers/${encodeURIComponent(name)}`;
  });
  protected readonly missing = computed(() => {
    const error = this.printer.error();
    return error && errorText(error);
  });
  private readonly saved = computed(() => (this.printer.hasValue() ? this.printer.value() : NEW));
  protected readonly model = linkedSignal(() => ({ ...this.saved() }));
  protected readonly fields = form(this.model, (path) => {
    required(path.name);
    maxLength(path.name, 60);
    required(path.host);
    required(path.profile);
  });
  /** What was edited. Someone may have changed the plate somewhere else in the meantime. */
  private readonly edited = computed(() => {
    const before = this.saved();
    return Object.fromEntries(
      Object.entries(this.model()).filter(
        ([key, value]) => value !== before[key as keyof PrinterDetails],
      ),
    ) as Partial<PrinterDetails>;
  });
  protected readonly changed = computed(() => Object.keys(this.edited()).length > 0);
  protected readonly host = computed(() => this.model().host.trim());
  /** Belongs to one address, so it goes away when that is edited. */
  protected readonly found = linkedSignal<string, { ok: boolean; text: string } | undefined>({
    source: this.host,
    computation: () => undefined,
  });

  /** The list of all machines is long, and only this one can print. */
  private readonly profiles = httpResource<ProfileList>(() => ({
    url: '/api/profiles/machine',
    params: { search: 'Ender-3 V3 KE' },
  }));
  protected readonly machines = computed(() => {
    const names = this.profiles.hasValue()
      ? this.profiles.value().profiles.map((profile) => profile.name)
      : [];
    const current = this.model().profile;
    return names.includes(current) ? names : [current, ...names];
  });

  protected readonly removal = computed<Question>(() => ({
    title: `Remove ${this.name()}? A print that runs on it goes on.`,
    button: 'Remove',
    run: async () => {
      await this.slicer.removePrinter(this.name() ?? '');
      await this.router.navigateByUrl('/printer');
    },
  }));

  protected async test(): Promise<void> {
    const host = this.host();
    this.testing.set(true);
    const found = await this.slicer.testPrinter(host).then(
      ({ state, camera }) => ({
        ok: true,
        text: `Found an Ender-3 V3 KE${camera ? ' with a camera' : ''}. State: ${STATES[state]}`,
      }),
      (error) => ({ ok: false, text: errorText(error) }),
    );
    this.testing.set(false);
    if (host === this.host()) this.found.set(found);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.changed() || !this.fields().valid() || this.saving()) return;
    this.saving.set(true);
    try {
      const name = this.name();
      if (name === undefined) await this.slicer.addPrinter(this.model());
      else await this.slicer.changePrinter(name, this.edited());
      toast.success(name === undefined ? 'Printer added' : 'Saved');
      await this.router.navigateByUrl('/printer');
    } catch (error) {
      showError(error);
    } finally {
      this.saving.set(false);
    }
  }
}
