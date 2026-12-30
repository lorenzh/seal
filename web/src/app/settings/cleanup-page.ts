import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { errorText, Slicer } from '../api/slicer';
import { valuesOf } from './question-form';
import { SettingsPane } from './settings-pane';

/** How long slicer keeps jobs that nobody uses. */
@Component({
  selector: 'app-cleanup-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmInput, HlmLabel, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane name="Old jobs">
      <p>
        slicer deletes a job when nobody sliced or printed it for some time. Its G-code, its checks and their
        photos go with it. This cannot be undone.
      </p>
      <p class="text-muted-foreground">
        Models on the Files page and calibrations stay. A model that is not on the Files page goes with its
        last job.
      </p>
      @if (cleanup(); as cleanup) {
        <form class="grid grid-cols-[minmax(0,1fr)] gap-5" (submit)="save($event)">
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
              [value]="cleanup.afterDays"
            />
            <p id="days-help" class="text-sm text-muted-foreground">0 keeps all jobs.</p>
          </div>
          @if (problem(); as text) {
            <p role="alert" class="text-destructive">{{ text }}</p>
          }
          <button hlmBtn type="submit" class="justify-self-start" [disabled]="busy()">Save</button>
        </form>
      }
    </app-settings-pane>
  `,
})
export class CleanupPage {
  private readonly slicer = inject(Slicer);
  protected readonly cleanup = computed(() => this.slicer.settings()?.cleanup);
  protected readonly busy = signal(false);
  protected readonly problem = signal('');

  protected async save(event: Event): Promise<void> {
    const afterDays = Number(valuesOf(event)('afterDays'));
    this.busy.set(true);
    this.problem.set('');
    try {
      await this.slicer.changeSettings({ cleanup: { afterDays } });
      toast.success('Saved');
    } catch (error) {
      this.problem.set(errorText(error));
    } finally {
      this.busy.set(false);
    }
  }
}
