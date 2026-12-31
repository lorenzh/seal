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
import { Router } from '@angular/router';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { errorText, Seal, showError } from '../api/seal';
import type { Area, Camera, CameraInput } from '../api/types';
import { RemoveButton } from '../ui/remove-button';
import { sameArea } from './area';
import { AreaPicker } from './area-picker';
import { SettingsPane } from './settings-pane';

/** Without the top, as on the server. */
const USUAL_AREA: Area = { x: 0, y: 30, width: 100, height: 70 };

/** Adds a camera, or changes and deletes one. */
@Component({
  selector: 'app-camera-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AreaPicker, HlmButton, HlmCheckbox, HlmInput, HlmLabel, RemoveButton, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane [name]="saved()?.name ?? 'New camera'" back="/settings/cameras" backLabel="All cameras">
      @if (missing(); as text) {
        <p role="alert" class="text-destructive">{{ text }}</p>
      } @else {
        <form class="grid grid-cols-[minmax(0,1fr)] gap-4" (submit)="save($event)">
          <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <label hlmLabel for="camera-name">Name</label>
            <input
              hlmInput
              #label
              id="camera-name"
              autocomplete="off"
              maxlength="60"
              placeholder="From above"
              aria-describedby="camera-name-help"
              [value]="name()"
              (input)="name.set(label.value)"
            />
            <p id="camera-name-help" class="text-sm text-muted-foreground">Agents see this name, but never the address.</p>
          </div>
          <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <label hlmLabel for="camera-url">Address of the camera</label>
            <input
              hlmInput
              #address
              id="camera-url"
              type="url"
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              maxlength="1000"
              aria-describedby="camera-help"
              [placeholder]="saved()?.place ? 'Saved. Leave it empty to keep it.' : 'http://192.0.2.30:8080/snapshot'"
              [value]="url()"
              (input)="url.set(address.value.trim())"
            />
            <div id="camera-help" class="grid gap-1 text-sm text-muted-foreground">
              @if (saved()?.place; as place) {
                <p class="wrap-anywhere">Now at {{ place }}. The rest of the address stays on the server.</p>
              }
              <p>
                It leads to a JPEG or to an MJPEG stream. A USB webcam needs a small program for that, and so does an
                RTSP camera.
                <a
                  class="text-coral underline underline-offset-3"
                  href="https://github.com/lorenzh/seal/blob/main/docs/camera.md"
                  target="_blank"
                  rel="noreferrer"
                  >How to set it up</a
                >
              </p>
            </div>
          </div>
          <div class="grid grid-cols-[minmax(0,1fr)] gap-2">
            <button hlmBtn type="button" variant="outline" [class]="wrapping" [disabled]="!hasAddress() || testing()" (click)="test()">
              {{ testing() ? 'Looking' : 'Test camera' }}
            </button>
            @if (problem(); as text) {
              <p role="alert" class="text-destructive wrap-anywhere">{{ text }}</p>
            }
            @if (picture(); as picture) {
              <p class="text-sm text-muted-foreground">
                Choose what the print monitoring may see. Drag the corners, or draw a new area outside of the old one.
                The dark part never goes to TypeSafe.
              </p>
              <app-area-picker [picture]="picture" [(area)]="area" (broken)="broken()" />
              <label class="flex min-h-11 items-center gap-3">
            <hlm-checkbox [checked]="live()" (checkedChange)="live.set($event)" />
            <span class="min-w-0 flex-1">
              Show only this part in the live view too
              <span class="block text-sm text-muted-foreground">Your agents still get the whole picture.</span>
            </span>
          </label>
            } @else {
              <p class="text-sm text-muted-foreground">
                In its picture you choose which part the print monitoring may see. Until then it leaves out the top.
              </p>
            }
          </div>
          <button hlmBtn type="submit" [class]="wrapping" [disabled]="!changed() || !valid() || saving()">
            {{ id() ? 'Save' : 'Add camera' }}
          </button>
        </form>
        @if (saved(); as saved) {
          <app-remove-button
            label="Delete camera"
            [title]="'Delete ' + saved.name + '? Photos of earlier checks stay.'"
            [run]="remove"
          />
        }
      }
    </app-settings-pane>
  `,
})
export class CameraForm {
  /** Set to change a camera. */
  readonly id = input<string>();
  /** From the address: the printer whose page led here. It goes back there. */
  readonly printer = input<string>();

  private readonly seal = inject(Seal);
  private readonly router = inject(Router);
  protected readonly wrapping =
    'h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9';
  private readonly cameras = httpResource<Camera[]>(() => (this.id() ? '/api/cameras' : undefined));
  protected readonly saved = computed(() =>
    this.cameras.hasValue() ? this.cameras.value().find(({ id }) => id === this.id()) : undefined,
  );
  protected readonly missing = computed(() => {
    const error = this.cameras.error();
    if (error) return errorText(error);
    return this.cameras.hasValue() && !this.saved() ? 'This camera is gone' : '';
  });

  protected readonly name = linkedSignal(() => this.saved()?.name ?? '');
  protected readonly url = signal('');
  protected readonly area = linkedSignal<Area>(() => this.saved()?.area ?? USUAL_AREA);
  protected readonly live = linkedSignal(() => this.saved()?.areaLive ?? false);
  protected readonly hasAddress = computed(() => !!this.url() || !!this.saved()?.place);
  protected readonly valid = computed(() => !!this.name().trim() && this.hasAddress());
  private readonly edited = computed<Partial<CameraInput>>(() => {
    const [name, area, saved] = [this.name().trim(), this.area(), this.saved()];
    return {
      ...(name !== saved?.name && { name }),
      ...(this.url() && { url: this.url() }),
      ...(!(saved && sameArea(area, saved.area)) && { area }),
      ...(this.live() !== (saved?.areaLive ?? false) && { areaLive: this.live() }),
    };
  });
  protected readonly changed = computed(() => Object.keys(this.edited()).length > 0);

  protected readonly saving = signal(false);
  protected readonly testing = signal(false);
  /** Both belong to one address, so they go away when that is edited. */
  protected readonly problem = linkedSignal<string, string>({
    source: () => this.url(),
    computation: () => '',
  });
  protected readonly picture = linkedSignal<string, string>({
    source: () => this.url(),
    computation: () => '',
  });
  private last = '';

  constructor() {
    inject(DestroyRef).onDestroy(() => URL.revokeObjectURL(this.last));
    // A saved camera shows its picture at once, because that is where the area is chosen.
    effect(() => {
      if (this.saved()?.place) untracked(() => void this.test());
    });
  }

  protected broken(): void {
    this.picture.set('');
    this.problem.set('The camera sent a picture that cannot be shown');
  }

  protected async test(): Promise<void> {
    const [url, id] = [this.url(), this.id()];
    this.testing.set(true);
    this.problem.set('');
    try {
      const photo = await this.seal.testCamera({
        ...(url && { url }),
        ...(id !== undefined && { id }),
      });
      if (url !== this.url()) return;
      URL.revokeObjectURL(this.last);
      this.last = URL.createObjectURL(photo);
      this.picture.set(this.last);
    } catch (error) {
      if (url !== this.url()) return;
      this.picture.set('');
      this.problem.set(errorText(error));
    } finally {
      this.testing.set(false);
    }
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.changed() || !this.valid() || this.saving()) return;
    this.saving.set(true);
    try {
      const [id, printer] = [this.id(), this.printer()];
      if (id) await this.seal.changeCamera(id, this.edited());
      else await this.seal.addCamera(this.edited() as CameraInput);
      toast.success(id ? 'Saved' : 'Camera added');
      await this.router.navigate(
        printer ? ['/settings/printers', printer, 'edit'] : ['/settings', 'cameras'],
      );
    } catch (error) {
      showError(error);
    } finally {
      this.saving.set(false);
    }
  }

  protected readonly remove = async (): Promise<void> => {
    await this.seal.removeCamera(this.id() ?? '');
    await this.router.navigateByUrl('/settings/cameras');
  };
}
