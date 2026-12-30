import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { Seal } from '../api/seal';
import { SettingsPane } from './settings-pane';

/** How long Seal keeps jobs that nobody uses. */
@Component({
  selector: 'app-cleanup-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmInput, HlmLabel, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane name="Old jobs">
      <p>
        Seal deletes a job when nobody sliced or printed it for some time. Its G-code, its checks and their
        photos go with it. This cannot be undone.
      </p>
      <p class="text-muted-foreground">
        Models on the Files page and calibrations stay. A model that is not on the Files page goes with its
        last job.
      </p>
      @if (cleanup(); as cleanup) {
        <div class="grid grid-cols-[minmax(0,1fr)] gap-5">
          <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            <label hlmLabel for="afterDays">Delete after … days</label>
            <input
              hlmInput
              id="afterDays"
              name="afterDays"
              type="number"
              inputmode="numeric"
              class="max-w-40"
              min="0"
              max="3650"
              step="1"
              required
              aria-describedby="days-help"
              enterkeyhint="done"
              [value]="cleanup.afterDays"
              (input)="type($any($event.target))"
              (change)="save($any($event.target))"
            />
            <p id="days-help" class="text-sm text-muted-foreground">0 keeps all jobs.</p>
          </div>
          @if (problem(); as text) {
            <p role="alert" class="text-destructive">{{ text }}</p>
          }
        </div>
      }
    </app-settings-pane>
  `,
})
export class CleanupPage {
  private readonly seal = inject(Seal);
  protected readonly cleanup = computed(() => this.seal.settings()?.cleanup);
  protected readonly problem = signal('');
  /** What was typed and is not saved yet. */
  private typed?: number;

  constructor() {
    // Someone may go back while the field is still in use.
    inject(DestroyRef).onDestroy(() => this.typed !== undefined && this.send(this.typed));
  }

  protected type(field: HTMLInputElement): void {
    this.typed = field.validity.valid ? field.valueAsNumber : undefined;
  }

  protected async save(field: HTMLInputElement): Promise<void> {
    this.typed = undefined;
    this.problem.set(field.validity.valid ? '' : `Not saved. ${field.validationMessage}`);
    if (!field.validity.valid) return;
    if (!(await this.send(field.valueAsNumber))) field.value = `${this.cleanup()?.afterDays ?? ''}`;
  }

  /** Deleting cannot be undone, so it says what it will do now. */
  private send(afterDays: number): Promise<boolean> {
    if (afterDays === this.cleanup()?.afterDays) return Promise.resolve(true);
    const days = afterDays === 1 ? '1 day' : `${afterDays} days`;
    const what = afterDays ? `Unused jobs are deleted after ${days}` : 'All jobs stay';
    return this.seal.save(
      () => this.seal.changeSettings({ cleanup: { afterDays } }),
      `Saved. ${what}`,
    );
  }
}
