import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';

/** Whether agents may pause one print without asking. */
@Component({
  selector: 'app-guard-choice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmCheckbox],
  host: { class: 'block' },
  template: `
    <label class="flex min-h-11 items-center gap-3">
      <hlm-checkbox [checked]="on()" [disabled]="disabled()" (checkedChange)="on.set($event)" />
      <span class="min-w-0 flex-1">
        Emergency pause
        <span class="block text-sm text-muted-foreground">
          Agents may pause this print when they see a problem. Only you can resume it.
        </span>
      </span>
    </label>
  `,
})
export class GuardChoice {
  readonly on = model(false);
  readonly disabled = input(false);
}
