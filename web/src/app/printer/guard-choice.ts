import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { Seal } from '../api/seal';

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
          @if (turnedOff()) {
            Does nothing now: agents do not have the tool emergency_pause. Turn it on in the settings, under MCP.
          } @else {
            Agents may pause this print when they see a problem. Only you can resume it.
            Only tested on an Ender-3 V3 KE, so keep an eye on the print.
          }
        </span>
      </span>
    </label>
  `,
})
export class GuardChoice {
  private readonly seal = inject(Seal);
  protected readonly turnedOff = computed(() =>
    this.seal
      .settings()
      ?.tools.some(({ tools }) => tools.some(({ name, on }) => name === 'emergency_pause' && !on)),
  );
  readonly on = model(false);
  readonly disabled = input(false);
}
