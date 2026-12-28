import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { wasCancelled } from '../api/login';
import { errorText } from '../api/slicer';

/** Something that needs a second yes from the owner. */
export type Question = {
  title: string;
  button: string;
  /** Asks for the password once more, so that an open browser is not enough. */
  password?: boolean;
  /** Asks for a new password too. */
  newPassword?: boolean;
  /** Asks for a name too. */
  name?: { label: string; value: string };
  /** Asks whether an agent may print too. */
  mayPrint?: boolean;
  run: (answer: {
    password: string;
    newPassword: string;
    name: string;
    mayPrint: boolean;
  }) => Promise<unknown>;
};

/** Asks a question right where the button was, and does it. */
@Component({
  selector: 'app-question-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmCheckbox, HlmInput, HlmLabel],
  template: `
    <form
      class="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-xl bg-muted p-4"
      (submit)="answer($event)"
    >
      <h3 class="font-medium wrap-anywhere">{{ question().title }}</h3>
      @if (question().name; as name) {
        <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <label hlmLabel for="name">{{ name.label }}</label>
          <input
            hlmInput
            id="name"
            name="name"
            class="bg-background"
            maxlength="60"
            autocomplete="off"
            required
            [value]="name.value"
          />
        </div>
      }
      @if (question().mayPrint) {
        <label class="flex min-h-11 items-center gap-3">
          <hlm-checkbox [checked]="mayPrint()" (checkedChange)="mayPrint.set($event)" />
          May ask for prints
        </label>
      }
      @if (question().password) {
        <input class="hidden" name="username" autocomplete="username" value="slicer" readonly />
        <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <label hlmLabel for="password">Your password</label>
          <input
            hlmInput
            id="password"
            name="password"
            type="password"
            class="bg-background"
            autocomplete="current-password"
            required
          />
        </div>
      }
      @if (question().newPassword) {
        <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <label hlmLabel for="new-password">New password</label>
          <input
            hlmInput
            id="new-password"
            name="new-password"
            type="password"
            class="bg-background"
            autocomplete="new-password"
            minlength="12"
            aria-describedby="new-password-rule"
            required
          />
          <p id="new-password-rule" class="text-sm text-muted-foreground">
            At least 12 characters. Your other browsers are signed out.
          </p>
        </div>
      }
      @if (problem(); as text) {
        <p role="alert" class="text-destructive">{{ text }}</p>
      }
      <div class="flex flex-wrap gap-2">
        <button hlmBtn type="submit" [disabled]="busy()">{{ question().button }}</button>
        <button hlmBtn type="button" variant="ghost" (click)="closed.emit(false)">Cancel</button>
      </div>
    </form>
  `,
})
export class QuestionForm {
  readonly question = input.required<Question>();
  /** True when it was done, false when the owner changed their mind. */
  readonly closed = output<boolean>();
  protected readonly mayPrint = signal(false);
  protected readonly problem = signal('');
  protected readonly busy = signal(false);

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    // The field that is always empty, otherwise the button.
    afterNextRender(() =>
      (
        host.nativeElement.querySelector<HTMLElement>('#password') ??
        host.nativeElement.querySelector<HTMLElement>('button')
      )?.focus(),
    );
  }

  protected async answer(event: Event): Promise<void> {
    const values = valuesOf(event);
    this.busy.set(true);
    this.problem.set('');
    try {
      await this.question().run({
        password: values('password'),
        newPassword: values('new-password'),
        name: values('name'),
        mayPrint: this.mayPrint(),
      });
      this.closed.emit(true);
    } catch (error) {
      if (!wasCancelled(error)) this.problem.set(errorText(error));
    } finally {
      this.busy.set(false);
    }
  }
}

export function valuesOf(event: Event): (name: string) => string {
  event.preventDefault();
  const values = new FormData(event.target as HTMLFormElement);
  return (name) => String(values.get(name) ?? '');
}
