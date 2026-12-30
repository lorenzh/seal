import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { HlmToggleGroup, HlmToggleGroupItem } from '@spartan-ng/helm/toggle-group';
import { THEMES, Theme } from '../ui/theme';
import { SettingsPane } from './settings-pane';

/** Chooses between light and dark on this device. */
@Component({
  selector: 'app-appearance-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmToggleGroup, HlmToggleGroupItem, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane name="Appearance">
      <p id="theme-help">Only for this device. Automatic does the same as your other apps.</p>
      <div
        hlmToggleGroup
        type="single"
        [nullable]="false"
        [value]="theme.choice()"
        (valueChange)="theme.choose($any($event))"
        aria-label="Light or dark"
        aria-describedby="theme-help"
        class="grid w-full max-w-sm grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] switch-frame"
      >
        @for (theme of themes; track theme.choice) {
          <button hlmToggleGroupItem class="switch-item px-2!" [value]="theme.choice">{{ theme.name }}</button>
        }
      </div>
    </app-settings-pane>
  `,
})
export class AppearancePage {
  protected readonly theme = inject(Theme);
  protected readonly themes = THEMES;
}
