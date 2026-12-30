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
import { errorText, Seal, showError } from '../api/seal';
import {
  type Connection,
  PLATES,
  type PrinterAccess,
  type PrinterDetails,
  type PrinterInput,
  type ProfileList,
} from '../api/types';
import { type Question, QuestionForm } from '../settings/question-form';
import { BackLink } from '../ui/back-link';
import { CameraPicks } from './camera-picks';
import { STATES } from './states';

const NEW: PrinterInput = {
  name: '',
  host: '',
  profile: 'Creality Ender-3 V3 KE 0.4 nozzle',
  plate: 'Textured PEI Plate',
  connection: 'creality',
  secret: '',
  serial: '',
};

/** Adds a printer, or changes and removes one. */
@Component({
  selector: 'app-printer-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BackLink,
    CameraPicks,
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
              <label hlmLabel for="connection">Connection</label>
              <hlm-native-select
                selectId="connection"
                [value]="model().connection"
                (valueChange)="changeConnection($event ?? '')"
              >
                @for (option of connections(); track option.id) {
                  <option hlmNativeSelectOption [value]="option.id" [selected]="option.id === model().connection">
                    {{ option.name }}
                  </option>
                }
              </hlm-native-select>
              @if (connection(); as connection) {
                <div class="grid gap-1 text-sm text-muted-foreground">
                  <p>For {{ connection.printers }}.</p>
                  <p>
                    @if (connection.testedWith.length) {
                      Tested with: {{ connection.testedWith.join(', ') }}.
                    } @else {
                      Not tested with a real printer yet. Stay close to the first print.
                    }
                  </p>
                </div>
              }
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
                @if (connection()?.port; as port) {
                  For another port than {{ port }}, add it like 192.0.2.20:{{ port + 1 }}.
                }
              </p>
            </div>
            @if (connection()?.serial; as serial) {
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                <label hlmLabel for="serial">Serial number</label>
                <input
                  hlmInput
                  id="serial"
                  autocomplete="off"
                  autocapitalize="characters"
                  spellcheck="false"
                  aria-describedby="serial-help"
                  [formField]="fields.serial"
                />
                <p id="serial-help" class="text-sm text-muted-foreground">{{ serial.help }}</p>
              </div>
            }
            @if (connection()?.secret; as secret) {
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                <label hlmLabel for="secret">{{ secret.name }}{{ secret.required ? '' : ', if it has one' }}</label>
                <input
                  hlmInput
                  id="secret"
                  type="password"
                  autocomplete="new-password"
                  aria-describedby="secret-help"
                  [placeholder]="hasSecret() ? 'Saved. Leave it empty to keep it.' : ''"
                  [formField]="fields.secret"
                />
                <p id="secret-help" class="text-sm text-muted-foreground">{{ secret.help }}</p>
              </div>
            }
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
                <button
                  hlmBtn
                  type="button"
                  variant="outline"
                  [class]="wrapping"
                  [disabled]="!reachable() || testing()"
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
              <input
                hlmInput
                #machineSearch
                type="search"
                autocomplete="off"
                aria-label="Search machine profiles"
                placeholder="Search, for example for Voron 2.4"
                [value]="search()"
                (input)="search.set(machineSearch.value.trim())"
              />
              <hlm-native-select
                selectId="machine"
                [value]="model().profile"
                (valueChange)="fields.profile().value.set($event ?? '')"
              >
                @if (!model().profile) {
                  <option hlmNativeSelectOption value="" selected>Choose your printer and nozzle</option>
                }
                @for (option of machines(); track option) {
                  <option hlmNativeSelectOption [value]="option" [selected]="option === model().profile">
                    {{ option }}
                  </option>
                }
              </hlm-native-select>
              <p class="text-sm text-muted-foreground" role="status">
                {{ hidden() ? hidden() + ' more. Search to find them.' : 'It has to fit your printer and its nozzle.' }}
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
          @if (cameras(); as cameras) {
            <app-camera-picks class="border-t pt-5" [printer]="name() ?? ''" [saved]="cameras" />
          } @else if (!name()) {
            <p class="text-sm text-muted-foreground">
              Seal uses the camera in the printer, if it has one. You can choose other cameras once the printer is added.
            </p>
          }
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

  private readonly seal = inject(Seal);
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
  private readonly saved = computed<PrinterInput>(() => {
    if (!this.printer.hasValue()) return NEW;
    const { name, host, profile, plate, connection, serial } = this.printer.value();
    return { name, host, profile, plate, connection, serial: serial ?? '', secret: '' };
  });
  protected readonly model = linkedSignal(() => ({ ...this.saved() }));
  protected readonly fields = form(this.model, (path) => {
    required(path.name);
    maxLength(path.name, 60);
    required(path.host);
    required(path.profile);
    required(path.serial, { when: () => !!this.connection()?.serial });
    required(path.secret, {
      when: () => !!this.connection()?.secret?.required && !this.hasSecret(),
    });
  });

  private readonly known = httpResource<Connection[]>(() => '/api/printer-connections');
  protected readonly connections = computed(() =>
    this.known.hasValue() ? this.known.value() : [],
  );
  protected readonly connection = computed(() =>
    this.connections().find(({ id }) => id === this.model().connection),
  );
  /** Whether the server has one for this connection. It never tells it. */
  protected readonly hasSecret = computed(
    () =>
      this.printer.hasValue() &&
      this.printer.value().hasSecret &&
      this.saved().connection === this.model().connection,
  );
  /** What was edited. Someone may have changed the plate somewhere else in the meantime. */
  private readonly edited = computed(() => {
    const before = this.saved();
    return Object.fromEntries(
      Object.entries(this.model()).filter(
        ([key, value]) => value !== before[key as keyof PrinterInput],
      ),
    ) as Partial<PrinterInput>;
  });
  protected readonly changed = computed(() => Object.keys(this.edited()).length > 0);
  protected readonly cameras = computed(() =>
    this.printer.hasValue() ? this.printer.value().cameras : undefined,
  );
  /** What it takes to reach the printer. The server fills in a secret that it knows. */
  private readonly access = computed<PrinterAccess>(() => {
    const { connection, host, secret, serial } = this.model();
    return {
      ...{ connection, host: host.trim(), name: this.name() },
      ...(secret && { secret }),
      ...(serial && { serial }),
    };
  });
  protected readonly reachable = computed(
    () => !!this.access().host && this.fields.secret().valid() && this.fields.serial().valid(),
  );
  /** Belongs to one address, so it goes away when that is edited. */
  protected readonly found = linkedSignal<string, { ok: boolean; text: string } | undefined>({
    source: () => JSON.stringify(this.access()),
    computation: () => undefined,
  });

  /** Starts with the printers that this connection is made for. */
  protected readonly search = signal('');
  private readonly profiles = httpResource<ProfileList>(() => ({
    url: '/api/profiles/machine',
    params: { search: this.search() || (this.connection()?.machines ?? '') },
  }));
  private readonly listed = linkedSignal<ProfileList | undefined, ProfileList>({
    source: () => (this.profiles.hasValue() ? this.profiles.value() : undefined),
    computation: (list, previous) => list ?? previous?.value ?? { total: 0, profiles: [] },
  });
  protected readonly machines = computed(() => {
    const names = this.listed().profiles.map((profile) => profile.name);
    const current = this.model().profile;
    return !current || names.includes(current) ? names : [current, ...names];
  });
  protected readonly hidden = computed(() => this.listed().total - this.listed().profiles.length);

  /** Another connection is another printer, so nothing that belongs to the old one stays. */
  protected changeConnection(connection: string): void {
    const saved = this.saved();
    const back = connection === saved.connection;
    this.search.set('');
    this.model.update((model) => ({
      ...model,
      connection,
      secret: '',
      serial: back ? saved.serial : '',
      profile: back ? saved.profile : '',
    }));
  }

  protected readonly removal = computed<Question>(() => ({
    title: `Remove ${this.name()}? A print that runs on it goes on.`,
    button: 'Remove',
    run: async () => {
      await this.seal.removePrinter(this.name() ?? '');
      await this.router.navigateByUrl('/printer');
    },
  }));

  protected async test(): Promise<void> {
    const access = this.access();
    this.testing.set(true);
    const found = await this.seal.testPrinter(access).then(
      ({ model, status: { state, camera } }) => ({
        ok: true,
        text: `Found: ${model}${camera ? ', with a camera' : ''}. State: ${STATES[state]}`,
      }),
      (error) => ({ ok: false, text: errorText(error) }),
    );
    this.testing.set(false);
    if (access === this.access()) this.found.set(found);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.changed() || !this.fields().valid() || this.saving()) return;
    this.saving.set(true);
    try {
      const name = this.name();
      if (name === undefined) await this.seal.addPrinter(this.model());
      else await this.seal.changePrinter(name, this.edited());
      toast.success(name === undefined ? 'Printer added' : 'Saved');
      await this.router.navigateByUrl('/printer');
    } catch (error) {
      showError(error);
    } finally {
      this.saving.set(false);
    }
  }
}
