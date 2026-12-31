import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { errorText, Seal } from '../api/seal';
import type { Area, BuiltInCamera } from '../api/types';
import { WHOLE } from './area';
import { AreaPicker } from './area-picker';
import { SettingsPane } from './settings-pane';

/** The camera in a printer. Only the area for the monitoring can be chosen, and that is saved at once. */
@Component({
  selector: 'app-built-in-camera-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AreaPicker, HlmButton, HlmCheckbox, RouterLink, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane [name]="'Camera of ' + name()" back="/settings/cameras" backLabel="All cameras">
      @if (missing(); as text) {
        <p role="alert" class="text-destructive">{{ text }}</p>
      }
      @if (camera(); as camera) {
        <div class="grid grid-cols-[minmax(0,1fr)] gap-2">
          <p>Choose what the print monitoring may see. Drag the corners, or draw a new area outside of the old one.</p>
          <p class="text-muted-foreground">
            The dark part never goes to TypeSafe.
          </p>
          @if (!camera.used) {
            <p class="text-muted-foreground">
              Nothing uses this camera right now.
              <a class="text-coral underline underline-offset-3" [routerLink]="['/settings/printers', name(), 'edit']">Tick it at the printer</a>
            </p>
          }
        </div>
        @if (picture(); as picture) {
          <app-area-picker [picture]="picture" [(area)]="area" (chosen)="save($event)" (broken)="broken()" />
          <label class="flex min-h-11 items-center gap-3">
            <hlm-checkbox [checked]="live()" (checkedChange)="showLive($event)" />
            <span class="min-w-0 flex-1">
              Show only this part in the live view too
              <span class="block text-sm text-muted-foreground">Your agents still get the whole picture.</span>
            </span>
          </label>
        }
        @if (problem(); as text) {
          <p role="alert" class="text-destructive wrap-anywhere">{{ text }}</p>
        }
        <button
          hlmBtn
          type="button"
          variant="outline"
          class="h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9"
          [disabled]="looking()"
          (click)="look()"
        >
          {{ looking() ? 'Looking' : 'Take a new picture' }}
        </button>
      }
    </app-settings-pane>
  `,
})
export class BuiltInCameraPage {
  /** The printer. */
  readonly name = input.required<string>();

  private readonly seal = inject(Seal);
  private readonly cameras = httpResource<BuiltInCamera[]>(() => '/api/cameras/built-in');
  protected readonly camera = computed(() =>
    this.cameras.hasValue()
      ? this.cameras.value().find(({ printer }) => printer === this.name())
      : undefined,
  );
  protected readonly missing = computed(() => {
    const error = this.cameras.error();
    if (error) return errorText(error);
    return this.cameras.hasValue() && !this.camera() ? 'This printer has no camera' : '';
  });
  protected readonly area = linkedSignal<Area>(() => this.camera()?.area ?? WHOLE);
  protected readonly live = linkedSignal(() => this.camera()?.areaLive ?? false);
  protected readonly picture = signal('');
  protected readonly problem = signal('');
  protected readonly looking = signal(false);
  /** What the server has by now, when it was changed here. */
  private kept?: Area;
  private last = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => URL.revokeObjectURL(this.picture()));
    effect(() => {
      if (this.camera()) untracked(() => void this.look());
    });
  }

  protected async look(): Promise<void> {
    this.looking.set(true);
    this.problem.set('');
    try {
      const photo = await this.seal.testCamera({ printer: this.name() });
      this.show(URL.createObjectURL(photo));
    } catch (error) {
      this.problem.set(errorText(error));
    } finally {
      this.looking.set(false);
    }
  }

  protected broken(): void {
    this.show('');
    this.problem.set('The camera sent a picture that cannot be shown');
  }

  protected async save(area: Area): Promise<void> {
    const turn = ++this.last;
    if (await this.seal.save(() => this.seal.changeBuiltInCamera(this.name(), { area }))) {
      this.kept = area;
    } else if (turn === this.last) {
      this.area.set(this.kept ?? this.camera()?.area ?? WHOLE);
    }
  }

  protected async showLive(areaLive: boolean): Promise<void> {
    this.live.set(areaLive);
    const saved = await this.seal.save(() =>
      this.seal.changeBuiltInCamera(this.name(), { areaLive }),
    );
    if (!saved) this.live.set(!areaLive);
  }

  private show(picture: string): void {
    URL.revokeObjectURL(this.picture());
    this.picture.set(picture);
  }
}
