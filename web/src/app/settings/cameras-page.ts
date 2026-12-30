import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { errorText } from '../api/seal';
import type { BuiltInCamera, Camera } from '../api/types';
import { SettingsPane } from './settings-pane';

/** The cameras in the printers, and those next to them. */
@Component({
  selector: 'app-cameras-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, RouterLink, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane name="Cameras">
      <a bar hlmBtn variant="outline" class="h-auto min-h-11 max-w-full whitespace-normal lg:min-h-9" routerLink="/settings/cameras/new">Add camera</a>
      <div class="grid grid-cols-[minmax(0,1fr)] gap-2">
        <p>
          Webcams and other cameras in your network. Add them here, then tick them at a printer. A camera that is built
          into a printer is here already. Open one to choose which part of its picture the monitoring may see.
        </p>
        <p class="text-muted-foreground">
          The print monitoring looks through every camera that is ticked. It was only measured with the camera of an
          Ender-3 V3 KE. With another camera it can miss more, or be wrong more often.
        </p>
      </div>
      @if (problem(); as text) {
        <p role="alert" class="text-destructive wrap-anywhere">{{ text }}</p>
      }
      @if (cameras(); as cameras) {
        <ul class="-mx-2 grid grid-cols-[minmax(0,1fr)]">
          @for (camera of builtIn(); track camera.printer) {
            <li>
              <a class="row" [routerLink]="['/settings/cameras/printer', camera.printer]">
                <span class="min-w-0">
                  <span class="block font-medium wrap-anywhere">Camera of {{ camera.printer }}</span>
                  <span class="block text-sm text-muted-foreground">Built into the printer</span>
                  <span class="block text-sm text-muted-foreground">{{ camera.used ? 'Watches it' : 'Not ticked at the printer' }}</span>
                </span>
              </a>
            </li>
          }
          @for (camera of cameras; track camera.id) {
            <li>
              <a class="row" [routerLink]="['/settings/cameras', camera.id]">
                <span class="min-w-0">
                  <span class="block font-medium wrap-anywhere">{{ camera.name }}</span>
                  <span class="block text-sm wrap-anywhere" [class]="camera.place ? 'text-muted-foreground' : 'text-destructive'">
                    {{ camera.place || 'Enter its address again' }}
                  </span>
                  <span class="block text-sm text-muted-foreground wrap-anywhere">{{ camera.use }}</span>
                </span>
              </a>
            </li>
          } @empty {
            @if (!builtIn().length) {
              <li class="px-2 text-muted-foreground">No camera yet.</li>
            }
          }
        </ul>
      }
    </app-settings-pane>
  `,
})
export class CamerasPage {
  private readonly inPrinters = httpResource<BuiltInCamera[]>(() => '/api/cameras/built-in');
  protected readonly builtIn = computed(() =>
    this.inPrinters.hasValue() ? this.inPrinters.value() : [],
  );
  private readonly resource = httpResource<Camera[]>(() => '/api/cameras');
  protected readonly cameras = computed(() =>
    this.resource.hasValue()
      ? this.resource.value().map(({ printers, ...camera }) => ({
          ...camera,
          use: printers.length ? `Watches ${printers.join(', ')}` : 'Not used by a printer',
        }))
      : undefined,
  );
  protected readonly problem = computed(() => {
    const error = this.resource.error() ?? this.inPrinters.error();
    return error && errorText(error);
  });
}
