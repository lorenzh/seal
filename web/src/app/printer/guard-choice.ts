import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { Seal } from '../api/seal';

/** Whether agents and the print monitoring may pause one print without asking. */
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
          @if (!who()) {
            Does nothing now: agents do not have the tool emergency_pause, and Seal does not check prints. Turn
            one of them on in the settings, under MCP or Print monitoring.
          } @else {
            {{ who() }} may pause this print when something looks wrong. Only you can resume it.
            Only tested on an Ender-3 V3 KE, so keep an eye on the print.
          }
        </span>
      </span>
    </label>
  `,
})
export class GuardChoice {
  private readonly seal = inject(Seal);
  /** Who watches the print now. */
  protected readonly who = computed(() => {
    const settings = this.seal.settings();
    const off = settings?.tools.some(({ tools }) =>
      tools.some(({ name, on }) => name === 'emergency_pause' && !on),
    );
    const checks = settings?.monitoring?.on && settings.monitoring.pauseFor.length > 0;
    if (off) return checks ? 'The print monitoring' : '';
    return checks ? 'Agents and the print monitoring' : 'Agents';
  });
  readonly on = model(false);
  readonly disabled = input(false);
}
