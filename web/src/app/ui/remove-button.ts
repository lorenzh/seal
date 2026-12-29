import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { type Question, QuestionForm } from '../settings/question-form';

/** Deletes something after a second yes, asked right here. */
@Component({
  selector: 'app-remove-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, QuestionForm],
  host: { class: 'grid grid-cols-[minmax(0,1fr)]' },
  template: `
    @if (asking()) {
      <app-question-form [question]="question()" (closed)="asking.set(false)" />
    } @else {
      <button
        hlmBtn
        type="button"
        variant="ghost"
        class="h-auto min-h-11 max-w-full justify-self-center whitespace-normal text-destructive lg:min-h-9"
        (click)="asking.set(true)"
      >
        {{ label() }}…
      </button>
    }
  `,
})
export class RemoveButton {
  readonly label = input.required<string>();
  /** Says what goes with it, and what stays. */
  readonly title = input.required<string>();
  readonly run = input.required<() => Promise<unknown>>();
  protected readonly asking = signal(false);
  protected readonly question = computed<Question>(() => ({
    title: this.title(),
    button: 'Delete',
    run: () => this.run()(),
  }));
}
