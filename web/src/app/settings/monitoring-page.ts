import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { errorText, Seal } from '../api/seal';
import type { Monitoring, ProblemKind } from '../api/types';
import { SettingsPane } from './settings-pane';

type NumberName = 'firstLayers' | 'firstMinutes' | 'laterMinutes' | 'photos' | 'cutPercent';
/** The limits are the ones of the server. */
const NUMBERS: { name: NumberName; label: string; min: number; max: number }[] = [
  { name: 'firstLayers', label: 'Up to layer', min: 0, max: 100 },
  { name: 'firstMinutes', label: 'Check every … minutes', min: 1, max: 120 },
  { name: 'laterMinutes', label: 'After that every … minutes', min: 1, max: 120 },
];

/** What can pause a print, in the order of the server. */
const CAUSES: { kind: ProblemKind; label: string }[] = [
  { kind: 'loose', label: 'A part came off the plate' },
  { kind: 'tangle', label: 'Many loose strands' },
  { kind: 'strand', label: 'A single strand sticks up' },
  { kind: 'blob', label: 'A lump at the nozzle' },
];

/** Whether and how often Seal lets a model look at the prints. */
@Component({
  selector: 'app-monitoring-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmCheckbox, HlmInput, HlmLabel, RouterLink, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane name="Print monitoring">
      <a bar hlmBtn variant="outline" routerLink="/printer/checks">Checks</a>
      <div class="grid grid-cols-[minmax(0,1fr)] gap-2">
        <p>
          Seal takes photos of a running print and asks a model by
          <a class="text-coral underline underline-offset-3" href="https://typesafe.ai" target="_blank" rel="noreferrer">TypeSafe</a>
          whether something went wrong, and tells you.
        </p>
        <p class="text-muted-foreground">
          Do not rely on it: nobody knows yet how often it is right, and it was only tested with the camera of an Ender-3 V3 KE.
          Keep an eye on the printer. If it can detect failed prints itself, use that.
        </p>
        <p class="text-muted-foreground">
          The photos leave your home: TypeSafe
          gets what the camera sees, without your name and without the name of the print.
        </p>
      </div>
      @if (monitoring(); as monitoring) {
        <div class="grid grid-cols-[minmax(0,1fr)] gap-5">
          <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <label hlmLabel for="key">API key</label>
            <input
              hlmInput
              id="key"
              name="key"
              type="password"
              autocomplete="off"
              maxlength="300"
              enterkeyhint="done"
              (change)="saveKey($any($event.target))"
              aria-describedby="key-help"
              [placeholder]="monitoring.hasKey ? 'Saved. Leave empty to keep it.' : ''"
            />
            <p id="key-help" class="text-sm text-muted-foreground">
              From your TypeSafe account. It stays on the server, and nobody can read it here again.
            </p>
          </div>
          <label class="flex min-h-11 items-center gap-3">
            <hlm-checkbox [checked]="on()" (checkedChange)="turn($event)" />
            Check every print
          </label>
          <label class="flex min-h-11 items-center gap-3">
            <hlm-checkbox [checked]="pause()" (checkedChange)="allowPause($event)" />
            <span class="min-w-0 flex-1">
              Pause the print when a second check confirms the problem
              <span class="block text-sm text-muted-foreground">
                For all prints. Without this, only a print with the emergency pause is paused. After a find, Seal looks up to three more times with new photos. When you do not answer
                within 10 minutes after the pause, it stops the print.
              </span>
            </span>
          </label>
          @if (on()) {
            <fieldset class="grid grid-cols-[minmax(0,1fr)] pl-7">
              <legend class="mb-1 text-muted-foreground">Pause for these. You only hear about the others.</legend>
              @for (cause of causes; track cause.kind) {
                <label class="flex min-h-11 items-center gap-3">
                  <hlm-checkbox [checked]="pauseFor().includes(cause.kind)" (checkedChange)="choose(cause.kind, $event)" />
                  <span class="min-w-0 flex-1">{{ cause.label }}</span>
                </label>
              }
            </fieldset>
          }
          <fieldset class="grid grid-cols-[repeat(auto-fit,minmax(min(11rem,100%),1fr))] items-end gap-4">
            <legend class="mb-2 basis-full text-muted-foreground">{{ rhythm() }}</legend>
            @for (field of numbers; track field.name) {
              <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                <label hlmLabel [for]="field.name">{{ field.label }}</label>
                <input
                  hlmInput
                  type="number"
                  inputmode="numeric"
                  step="1"
                  required
                  [id]="field.name"
                  [name]="field.name"
                  [min]="field.min"
                  [max]="field.max"
                  enterkeyhint="done"
                  [value]="monitoring[field.name]"
                  (input)="type(field.name, $any($event.target))"
                  (change)="saveNumber(field.name, $any($event.target))"
                />
              </div>
            }
          </fieldset>
          <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <label hlmLabel for="photos">Photos for each check</label>
            <input
              hlmInput
              id="photos"
              name="photos"
              type="number"
              inputmode="numeric"
              class="max-w-40"
              min="1"
              max="5"
              step="1"
              required
              aria-describedby="photos-help"
              enterkeyhint="done"
              [value]="monitoring.photos"
              (input)="type('photos', $any($event.target))"
              (change)="saveNumber('photos', $any($event.target))"
            />
            <p id="photos-help" class="text-sm text-muted-foreground">
              1 to 5 from each camera, the sharpest ones. More photos find more and cost more. With 1, a single photo
              also decides about strands and lumps.
            </p>
          </div>
          <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <label hlmLabel for="cutPercent">Cut off at the top of each photo, in percent</label>
            <input
              hlmInput
              id="cutPercent"
              name="cutPercent"
              type="number"
              inputmode="numeric"
              class="max-w-40"
              min="0"
              max="60"
              step="1"
              required
              aria-describedby="cut-help"
              enterkeyhint="done"
              [value]="monitoring.cutPercent"
              (input)="type('cutPercent', $any($event.target))"
              (change)="saveNumber('cutPercent', $any($event.target))"
            />
            <p id="cut-help" class="text-sm text-muted-foreground">
              Of the camera in a printer, which sees the room behind it there. That part is never sent.
              <a class="text-coral underline underline-offset-3" routerLink="/settings/cameras">Other cameras</a>
              have a value of their own.
            </p>
          </div>
          @if (problem(); as text) {
            <p role="alert" class="text-destructive">{{ text }}</p>
          }
          @if (monitoring.hasKey) {
            <button hlmBtn type="button" variant="ghost" class="h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9" (click)="removeKey()">
              Remove the key
            </button>
          }
        </div>
        @if (monitoring.hasKey) {
          <section class="grid grid-cols-[minmax(0,1fr)] gap-3 border-t pt-5" aria-labelledby="try">
            <div>
              <h2 id="try" class="text-lg tracking-tight">Try it</h2>
              <p class="text-muted-foreground">Makes one check now, with the photos of every camera, also when nothing prints.</p>
            </div>
            <div class="flex flex-wrap gap-2">
              @for (name of cameras(); track name) {
                <button hlmBtn variant="outline" class="h-auto min-h-11 max-w-full whitespace-normal lg:min-h-9" [disabled]="!!looking()" (click)="look(name)">
                  {{ looking() === name ? 'Looking, this takes some seconds' : 'Check ' + name }}
                </button>
              } @empty {
                <p>No printer with a camera can be reached.</p>
              }
            </div>
            @if (failure(); as text) {
              <p role="alert" class="text-destructive">{{ text }}</p>
            }
          </section>
        }
      }
    </app-settings-pane>
  `,
})
export class MonitoringPage {
  private readonly seal = inject(Seal);
  private readonly router = inject(Router);
  protected readonly numbers = NUMBERS;
  protected readonly causes = CAUSES;
  protected readonly monitoring = computed(() => this.seal.settings()?.monitoring);
  private readonly saved = computed(() => this.monitoring()?.on ?? false);
  protected readonly on = linkedSignal(() => this.saved());
  private readonly savedPause = computed(() => this.monitoring()?.pause ?? false);
  protected readonly pause = linkedSignal(() => this.savedPause());
  /** As text, so that a refresh with the same choice keeps what is being saved. */
  private readonly savedCauses = computed(() => this.monitoring()?.pauseFor.join() ?? '');
  protected readonly pauseFor = linkedSignal(() =>
    CAUSES.map(({ kind }) => kind).filter((kind) => this.savedCauses().split(',').includes(kind)),
  );
  /** What was typed but not saved yet. */
  private readonly typed = signal<Partial<Pick<Monitoring, NumberName>>>({});
  protected readonly rhythm = computed(() => {
    const monitoring = this.monitoring();
    return monitoring ? rhythmOf({ ...monitoring, ...this.typed() }) : '';
  });
  protected readonly cameras = computed(() =>
    this.seal
      .printers()
      .filter((printer) => printer.online && printer.status.camera)
      .map(({ name }) => name),
  );
  protected readonly problem = signal('');
  protected readonly looking = signal('');
  protected readonly failure = signal('');

  constructor() {
    // Someone may go back while a field is still in use.
    inject(DestroyRef).onDestroy(() => {
      const typed = this.typed();
      if (Object.keys(typed).length) this.send(typed);
    });
  }

  protected async turn(on: boolean): Promise<void> {
    this.on.set(on);
    if (!(await this.send({ on }))) this.on.set(this.saved());
  }

  protected async allowPause(pause: boolean): Promise<void> {
    this.pause.set(pause);
    if (!(await this.send({ pause }))) this.pause.set(this.savedPause());
  }

  protected async choose(kind: ProblemKind, on: boolean): Promise<void> {
    this.pauseFor.update((kinds) =>
      on ? [...kinds.filter((other) => other !== kind), kind] : kinds.filter((k) => k !== kind),
    );
    if (await this.send({ pauseFor: this.pauseFor() })) return;
    this.pauseFor.set(this.monitoring()?.pauseFor ?? []);
  }

  protected type(name: NumberName, field: HTMLInputElement): void {
    this.typed.update(({ [name]: _, ...others }) =>
      field.validity.valid ? { ...others, [name]: field.valueAsNumber } : others,
    );
  }

  protected async saveNumber(name: NumberName, field: HTMLInputElement): Promise<void> {
    const { valid } = field.validity;
    this.problem.set(valid ? '' : `Not saved. ${field.validationMessage}`);
    if (!valid || field.valueAsNumber === this.monitoring()?.[name]) return;
    const saved = await this.send({ [name]: field.valueAsNumber });
    this.typed.update(({ [name]: _, ...others }) => others);
    if (!saved) field.value = `${this.monitoring()?.[name] ?? ''}`;
  }

  protected async saveKey(field: HTMLInputElement): Promise<void> {
    const key = field.value.trim();
    if (key && (await this.send({ key }))) field.value = '';
  }

  protected async removeKey(): Promise<void> {
    this.on.set(false);
    if (!(await this.send({ key: '' }))) this.on.set(this.saved());
  }

  protected async look(printer: string): Promise<void> {
    this.looking.set(printer);
    this.failure.set('');
    try {
      await this.seal.checkNow(printer);
      await this.router.navigateByUrl('/printer/checks');
    } catch (error) {
      this.failure.set(errorText(error));
    } finally {
      this.looking.set('');
    }
  }

  private send(
    monitoring: Partial<Omit<Monitoring, 'hasKey'>> & { key?: string },
  ): Promise<boolean> {
    return this.seal.save(() => this.seal.changeSettings({ monitoring }));
  }
}

/** "Every minute up to layer 3, then every 5 minutes." */
export function rhythmOf(
  settings: Pick<Monitoring, 'firstLayers' | 'firstMinutes' | 'laterMinutes'>,
): string {
  const every = (minutes: number) => (minutes === 1 ? 'every minute' : `every ${minutes} minutes`);
  const { firstLayers, firstMinutes, laterMinutes } = settings;
  const text = firstLayers
    ? `${every(firstMinutes)} up to layer ${firstLayers}, then ${every(laterMinutes)}.`
    : `${every(laterMinutes)}.`;
  return `Seal looks ${text}`;
}
