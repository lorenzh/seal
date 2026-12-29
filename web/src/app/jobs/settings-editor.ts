import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import type { JobSettings, Profile, SettingValue } from '../api/types';
import { asText, settingName } from '../profiles/settings';
import {
  describeSettings,
  INFILLS,
  infillName,
  millimeters,
  otherSettings,
  pauseText,
  SUPPORTS,
  supportOf,
  textOf,
  withSetting,
  withSupport,
} from './job-settings';

const MOST_PAUSES = 20;

/** What this print does differently from its process profile, which stays as it is. */
@Component({
  selector: 'app-settings-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmInput, HlmLabel, HlmNativeSelect, HlmNativeSelectOption, NgIcon],
  providers: [provideIcons({ lucideChevronDown, lucideX })],
  host: { class: 'grid grid-cols-[minmax(0,1fr)] rounded-xl border' },
  template: `
    <button
      type="button"
      class="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-inset"
      [attr.aria-expanded]="open()"
      (click)="open.set(!open())"
    >
      <span class="min-w-0 flex-1">
        <span class="block font-medium">Only for this print</span>
        <span class="block text-sm text-muted-foreground wrap-anywhere">{{ summary() }}</span>
      </span>
      <ng-icon
        name="lucideChevronDown"
        class="flex-none transition-transform"
        [class.rotate-180]="open()"
        aria-hidden="true"
      />
    </button>
    @if (open()) {
      <div class="grid grid-cols-[minmax(0,1fr)] gap-4 px-3 pt-1 pb-3">
        <div class="grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-3">
          <div class="grid gap-1.5">
            <label hlmLabel for="infill">Infill</label>
            <hlm-native-select selectId="infill" [value]="pattern()" (valueChange)="set('sparse_infill_pattern', $event)">
              <option hlmNativeSelectOption value="" [selected]="!pattern()">{{ like(profilePattern()) }}</option>
              @for (option of patterns(); track option) {
                <option hlmNativeSelectOption [value]="option" [selected]="option === pattern()">
                  {{ infillName(option) }}
                </option>
              }
            </hlm-native-select>
          </div>
          <div class="grid gap-1.5">
            <label hlmLabel for="density">Infill in %</label>
            <input
              hlmInput
              id="density"
              type="number"
              inputmode="decimal"
              min="0"
              max="100"
              step="any"
              class="w-full min-w-0 tabular-nums"
              [placeholder]="density(profile())"
              [value]="density(settings())"
              (change)="setDensity($any($event.target))"
            />
          </div>
          <div class="grid gap-1.5">
            <label hlmLabel for="support">Support</label>
            <hlm-native-select selectId="support" [value]="support()" (valueChange)="setSupport($any($event))">
              <option hlmNativeSelectOption value="" [selected]="!support()">{{ like(profileSupport()) }}</option>
              @for (option of supports; track option[0]) {
                <option hlmNativeSelectOption [value]="option[0]" [selected]="option[0] === support()">
                  {{ option[1] }}
                </option>
              }
            </hlm-native-select>
          </div>
          <div class="grid gap-1.5">
            <label hlmLabel for="speed">Speed in %</label>
            <input
              hlmInput
              id="speed"
              type="number"
              inputmode="numeric"
              min="10"
              max="200"
              class="w-full min-w-0 tabular-nums"
              placeholder="100"
              [value]="value().speed ?? ''"
              (change)="setSpeed($any($event.target))"
            />
          </div>
        </div>

        @if (others().length) {
          <ul class="grid grid-cols-[minmax(0,1fr)] gap-1" aria-label="Other settings">
            @for (other of others(); track other[0]) {
              <li class="flex items-center gap-2">
                <span class="min-w-0 flex-1 text-sm wrap-anywhere">
                  {{ settingName(other[0]) }}
                  <span class="text-muted-foreground">{{ asText(other[1]) }}</span>
                </span>
                <button
                  hlmBtn
                  type="button"
                  variant="ghost"
                  class="size-11 flex-none px-0 lg:size-9"
                  [attr.aria-label]="settingName(other[0]) + ' like the profile'"
                  (click)="set(other[0], '')"
                >
                  <ng-icon name="lucideX" aria-hidden="true" />
                </button>
              </li>
            }
          </ul>
        }

        <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <label hlmLabel for="pause">Pause at a height in mm</label>
          <form class="flex flex-wrap gap-2" (submit)="$event.preventDefault(); addPause(height)">
            <input
              #height
              hlmInput
              id="pause"
              type="number"
              inputmode="decimal"
              min="0"
              step="any"
              class="w-full min-w-0 flex-1 basis-20 tabular-nums"
              aria-describedby="pause-help"
            />
            <button hlmBtn type="submit" variant="outline" class="h-auto min-h-11 lg:min-h-9">Add</button>
          </form>
          <p id="pause-help" class="text-sm text-muted-foreground" [class.text-destructive]="problem()">
            {{ problem() || 'The printer waits there until you resume it. You can also set it in the layers.' }}
          </p>
          @if (pauses().length) {
            <ul class="flex flex-wrap gap-2" aria-label="Pauses">
              @for (pause of pauses(); track pause) {
                <li>
                  <button
                    hlmBtn
                    type="button"
                    variant="outline"
                    class="h-auto min-h-11 tabular-nums lg:min-h-9"
                    [attr.aria-label]="'Remove the pause at ' + millimeters(pause)"
                    (click)="removePause(pause)"
                  >
                    {{ millimeters(pause) }}
                    <ng-icon name="lucideX" aria-hidden="true" />
                  </button>
                </li>
              }
            </ul>
          }
        </div>
      </div>
    }
  `,
})
export class SettingsEditor {
  readonly value = model.required<JobSettings>();
  /** The process profile, to show what it does by itself. */
  readonly process = input<string>();
  /** How high the print is, once that is known. */
  readonly top = input<number>();

  protected readonly open = signal(false);
  protected readonly problem = signal('');
  protected readonly supports = Object.entries(SUPPORTS);
  protected readonly infillName = infillName;
  protected readonly settingName = settingName;
  protected readonly asText = asText;
  protected readonly millimeters = millimeters;

  private readonly loaded = httpResource<Profile>(() => {
    const name = this.process();
    return this.open() && name ? `/api/profiles/process/${encodeURIComponent(name)}` : undefined;
  });
  protected readonly profile = computed<Record<string, SettingValue>>(() =>
    this.loaded.hasValue() ? this.loaded.value().settings : {},
  );
  protected readonly profilePattern = computed(() => {
    const pattern = textOf(this.profile(), 'sparse_infill_pattern');
    return pattern && infillName(pattern);
  });
  protected readonly profileSupport = computed(() => {
    const support = supportOf(this.profile());
    return support && SUPPORTS[support];
  });

  protected readonly settings = computed(() => this.value().settings ?? {});
  protected readonly pauses = computed(() => this.value().pauses ?? []);
  protected readonly pattern = computed(() => textOf(this.settings(), 'sparse_infill_pattern'));
  protected readonly patterns = computed(() => [
    ...new Set([...Object.keys(INFILLS), ...(this.pattern() ? [this.pattern()] : [])]),
  ]);
  protected readonly support = computed(() => supportOf(this.settings()) ?? '');
  protected readonly others = computed(() => otherSettings(this.settings()));
  protected readonly summary = computed(() => {
    const pauses = this.pauses();
    const texts = [
      describeSettings(this.value()),
      pauses.length && `Pause at ${pauseText(pauses)}`,
    ];
    return texts.filter(Boolean).join('. ') || 'Infill, support, speed and pauses like the profile';
  });

  protected like(value: string | undefined): string {
    return value ? `Like the profile (${value})` : 'Like the profile';
  }

  protected density(settings: Record<string, SettingValue>): string {
    return textOf(settings, 'sparse_infill_density').replace('%', '');
  }

  protected set(key: string, value: string | null | undefined): void {
    this.change({ settings: withSetting(this.settings(), key, value ?? '') });
  }

  protected setSupport(support: ReturnType<typeof this.support> | null): void {
    this.change({ settings: withSupport(this.settings(), support ?? '') });
  }

  protected setDensity(field: HTMLInputElement): void {
    const density = within(field, 0, 100);
    this.set('sparse_infill_density', density && `${density}%`);
  }

  protected setSpeed(field: HTMLInputElement): void {
    const speed = within(field, 10, 200);
    this.change({ speed: speed ? Number(speed) : undefined });
  }

  protected addPause(field: HTMLInputElement): void {
    const [height, top, pauses] = [field.valueAsNumber, this.top(), this.pauses()];
    if (Number.isNaN(height)) return;
    if (height <= 0) this.problem.set('Give a height above 0 mm.');
    else if (top !== undefined && height >= top) {
      this.problem.set(`The print is only ${millimeters(top)} high.`);
    } else if (pauses.length >= MOST_PAUSES) {
      this.problem.set(`A print has at most ${MOST_PAUSES} pauses.`);
    } else {
      this.problem.set('');
      field.value = '';
      this.change({ pauses: [...new Set([...pauses, height])].sort((a, b) => a - b) });
    }
  }

  protected removePause(height: number): void {
    this.change({ pauses: this.pauses().filter((pause) => pause !== height) });
  }

  private change(changes: JobSettings): void {
    this.value.update((value) => ({ ...value, ...changes }));
  }
}

/** The number in a field, kept within its limits. An empty field stays empty: like the profile. */
function within(field: HTMLInputElement, min: number, max: number): string {
  const value = field.valueAsNumber;
  field.value = Number.isNaN(value) ? '' : String(Math.min(max, Math.max(min, value)));
  return field.value;
}
