import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { Seal } from '../api/seal';
import { SettingsPane } from './settings-pane';

/** All printers, to set them up. What they do is on the page of the navigation. */
@Component({
  selector: 'app-printers-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, RouterLink, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane name="Printers">
      <a bar hlmBtn variant="outline" class="h-auto min-h-11 max-w-full whitespace-normal lg:min-h-9" routerLink="/settings/printers/new">Add printer</a>
      <p>The connection, machine profile and cameras of each printer. Agents never see its address or password.</p>
      <ul class="-mx-2 grid grid-cols-[minmax(0,1fr)]">
        @for (printer of printers(); track printer.name) {
          <li>
            <a class="row" [routerLink]="['/settings/printers', printer.name, 'edit']">
              <span class="min-w-0">
                <span class="block font-medium wrap-anywhere">{{ printer.name }}</span>
                <span class="block text-sm text-muted-foreground wrap-anywhere">{{ printer.profile }}</span>
              </span>
              @if (!printer.online) {
                <span class="text-sm text-muted-foreground">Not reachable</span>
              }
            </a>
          </li>
        } @empty {
          <li class="px-2 text-muted-foreground">{{ known() ? 'No printer yet.' : 'Loading' }}</li>
        }
      </ul>
    </app-settings-pane>
  `,
})
export class PrintersPage {
  private readonly seal = inject(Seal);
  protected readonly printers = this.seal.printers;
  protected readonly known = this.seal.printers.known;
}
