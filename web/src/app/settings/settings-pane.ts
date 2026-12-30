import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { BackLink } from '../ui/back-link';

/** The frame of one page of the settings. What has the attribute `bar` goes next to the title. */
@Component({
  selector: 'app-settings-pane',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLink],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="pane-bar">
      <app-back-link [class.lg:block!]="back() !== '/settings'" [to]="back()" [label]="backLabel()" />
      <h1 class="pane-title">{{ name() }}</h1>
      <ng-content select="[bar]" />
    </div>
    <div class="scroll-area">
      <div class="mx-auto grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-5 px-4 py-5">
        <ng-content />
      </div>
    </div>
  `,
})
export class SettingsPane {
  readonly name = input.required<string>();
  /** Set for a page below another one. */
  readonly back = input('/settings');
  readonly backLabel = input('All settings');
}
