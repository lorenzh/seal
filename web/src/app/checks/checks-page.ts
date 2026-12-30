import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { errorText, Slicer, showError } from '../api/slicer';
import type { Check, Checks, NewAnswers } from '../api/types';
import { BackLink } from '../ui/back-link';
import { clock, day, modelTitle } from '../ui/format';
import { RawData } from '../ui/raw-data';
import { ANSWERS, scoreText, verdictOf } from './verdict';

const REFRESH_MS = 15_000;

/** Every look that slicer took at a print: the photos that were sent and what came back. */
@Component({
  selector: 'app-checks-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLink, HlmButton, NgTemplateOutlet, RawData, RouterLink],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <ng-template #bars let-answers>
                <dl class="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-2 @lg:grid-cols-[repeat(2,minmax(0,1fr))]">
                  @for (answer of answers; track answer.name) {
                    <div class="grid grid-cols-[minmax(0,1fr)_auto] content-start gap-x-3 gap-y-1">
                      <dt>{{ answer.label }}</dt>
                      <dd class="tabular-nums" [class]="answer.bad ? 'font-medium text-destructive' : ''">{{ answer.percent }} %</dd>
                      <dd class="col-span-full h-1.5 overflow-hidden rounded-full bg-border" aria-hidden="true">
                        <span
                          class="block h-full rounded-full"
                          [class]="answer.bad ? 'bg-destructive' : 'bg-blue'"
                          [style.width.%]="answer.percent"
                        ></span>
                      </dd>
                      @if (slicer.developer()) {
                        <dd class="col-span-full text-sm text-muted-foreground">{{ answer.question }}</dd>
                      }
                    </div>
                  }
                </dl>
    </ng-template>
    <div class="pane-bar">
      <app-back-link class="lg:block!" to="/printer" label="Back to the printers" />
      <h1 class="pane-title">Checks</h1>
      <a hlmBtn variant="outline" routerLink="/settings/monitoring">Settings</a>
    </div>
    <div class="scroll-area">
      <div class="mx-auto grid max-w-4xl grid-cols-[minmax(0,1fr)] px-4 py-5">
        <p class="max-w-prose text-muted-foreground">
          What TypeSafe answered about your prints. {{ sure() }} % or more counts as a yes. {{ pauses() ? 'When a second check agrees, slicer pauses the print.' : 'slicer only tells you about it, the print goes on.' }} Every photo is also sent as two enlarged halves.
        </p>
        <p class="mt-3 max-w-prose text-muted-foreground">
          Help to find out how good it is: look at the photos and say whether there is a problem. Say Yes when you
          would go to the printer now, because a part is loose, plastic sticks up or a lump hangs at the nozzle.
          Flat marks on the plate are fine.
        </p>
        @for (line of score(); track line) {
          <p class="mt-3">{{ line }}</p>
        }
        <ul class="mt-2 divide-y">
          @for (check of checks(); track check.id) {
            <li class="grid grid-cols-[minmax(0,1fr)] gap-3 py-5">
              <div class="flex flex-wrap items-baseline gap-x-3">
                <h2 class="min-w-0 flex-1 basis-48 text-lg tracking-tight wrap-anywhere" [class.text-destructive]="check.bad">
                  {{ check.text }}
                </h2>
                <p class="text-sm text-muted-foreground tabular-nums">{{ check.when }}</p>
                <p class="basis-full text-sm text-muted-foreground wrap-anywhere">{{ check.about }}</p>
              </div>
              @if (check.photos.length) {
                <div class="flex snap-x gap-2 overflow-x-auto @3xl:grid @3xl:grid-cols-3" role="group" aria-label="Photos that were sent">
                  @for (photo of check.photos; track photo) {
                    <a
                      class="block w-[85%] flex-none snap-start overflow-hidden rounded-xl bg-muted outline-none focus-visible:ring-3 focus-visible:ring-inset @3xl:w-auto"
                      target="_blank"
                      [href]="photo"
                    >
                      <img class="aspect-5/2 w-full object-cover" loading="lazy" [src]="photo" [alt]="'Photo ' + ($index + 1) + ', opens in a new tab'" />
                    </a>
                  }
                </div>
              }
              @if (check.answers.length) {
                <ng-container [ngTemplateOutlet]="bars" [ngTemplateOutletContext]="{ $implicit: check.answers }" />
                <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Is there a problem on the photos?">
                  <span class="mr-1 text-muted-foreground">Is there a problem?</span>
                  @for (option of options; track option.name) {
                    <button
                      hlmBtn
                      [variant]="check.trouble === option.trouble ? 'secondary' : 'ghost'"
                      [attr.aria-pressed]="check.trouble === option.trouble"
                      (click)="rate(check.id, check.trouble === option.trouble ? null : option.trouble)"
                    >
                      {{ option.name }}
                    </button>
                  }
                </div>
              }
              @if (slicer.developer() && check.cost) {
                <p class="font-mono text-sm text-muted-foreground wrap-anywhere">{{ check.cost }}</p>
              }
              <app-raw-data label="Raw answer" [value]="check.raw" />
              @if (slicer.developer() && check.photos.length) {
                <button
                  hlmBtn
                  variant="outline"
                  class="h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9"
                  [disabled]="!!asking()"
                  (click)="askAgain(check.id)"
                >
                  {{ asking() === check.id ? 'Asking' : 'Ask again about these photos' }}
                </button>
                @if (check.again; as again) {
                  <div class="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl bg-muted p-4" role="status">
                    <h3 class="font-medium wrap-anywhere" [class.text-destructive]="again.bad">Now: {{ again.text }}</h3>
                    <ng-container [ngTemplateOutlet]="bars" [ngTemplateOutletContext]="{ $implicit: again.answers }" />
                    <p class="font-mono text-sm text-muted-foreground wrap-anywhere">{{ again.cost }}</p>
                  </div>
                }
              }
            </li>
          } @empty {
            @if (loaded()) {
              <li class="py-5">
                No checks yet. Turn on the monitoring in the
                <a class="text-blue underline underline-offset-3" routerLink="/settings/monitoring">settings</a>,
                or try it there once.
              </li>
            }
          }
        </ul>
        @if (problem(); as text) {
          <p role="alert" class="text-destructive">{{ text }}</p>
        }
        @if (more()) {
          <button hlmBtn variant="outline" class="justify-self-start" (click)="load(entries().at(-1)?.id)">
            Show older
          </button>
        }
      </div>
    </div>
  `,
})
export class ChecksPage {
  protected readonly slicer = inject(Slicer);
  protected readonly options = [
    { name: 'Yes', trouble: 'yes' },
    { name: 'No', trouble: 'no' },
    { name: 'Cannot tell', trouble: 'unclear' },
  ] as const;
  /** Everything that was loaded so far, the newest first. */
  protected readonly entries = signal<Check[]>([]);
  private readonly facts = signal<Pick<Checks, 'questions' | 'sure' | 'score'> | undefined>(
    undefined,
  );
  /** The check that is asked about again, and what came back. Only until the page is left. */
  protected readonly asking = signal('');
  private readonly again = signal<Record<string, NewAnswers>>({});
  protected readonly more = signal(false);
  protected readonly problem = signal('');
  protected readonly loaded = computed(() => !!this.facts());
  protected readonly sure = computed(() => Math.round((this.facts()?.sure ?? 0.7) * 100));
  protected readonly checks = computed(() => this.entries().map((check) => this.describe(check)));
  protected readonly pauses = computed(() => !!this.slicer.settings()?.monitoring.pause);
  protected readonly score = computed(() => scoreText(this.facts()?.score));

  constructor() {
    this.load();
    const timer = setInterval(() => !document.hidden && this.load(), REFRESH_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected async load(before?: string): Promise<void> {
    try {
      const { entries, more, ...facts } = await this.slicer.checks(before);
      // The first load and older ones say whether there is still more below.
      if (before || !this.loaded()) this.more.set(more);
      this.facts.set(facts);
      this.merge(entries);
      this.problem.set('');
    } catch (error) {
      this.problem.set(errorText(error));
    }
  }

  protected async rate(id: string, trouble: Check['trouble']): Promise<void> {
    try {
      const { raw, ...rated } = await this.slicer.rateCheck(id, trouble);
      this.merge([{ ...rated, raw: this.slicer.developer() ? raw : null }]);
      // The score counts all checks, also those that are not on the page.
      await this.load();
    } catch (error) {
      showError(error);
    }
  }

  protected async askAgain(id: string): Promise<void> {
    this.asking.set(id);
    try {
      const answers = await this.slicer.askAgain(id);
      this.again.update((known) => ({ ...known, [id]: answers }));
    } catch (error) {
      showError(error);
    } finally {
      this.asking.set('');
    }
  }

  private merge(checks: Check[]): void {
    this.entries.update((known) => {
      const all = new Map([...known, ...checks].map((check) => [check.id, check]));
      return [...all.values()].sort((a, b) => (a.id < b.id ? 1 : -1));
    });
  }

  private describe(check: Check) {
    const { sure = 1 } = this.facts() ?? {};
    const again = this.again()[check.id];
    const { id, at, printer, file, layer, answers, trouble, raw, reported } = check;
    const about = [
      modelTitle(file) || 'No print',
      printer,
      layer ? `layer ${layer}` : '',
      reported ? 'you got a notification' : '',
    ];
    return {
      ...{ id, trouble, raw, ...verdictOf(check, sure) },
      when: `${day(at)}, ${clock(new Date(at))}`,
      about: about.filter(Boolean).join(', '),
      photos: Array.from({ length: check.photos }, (_, i) => `/api/inspections/${id}/photos/${i}`),
      cost: check.model && `${check.model}, ${check.tokens} tokens, ${check.milliseconds} ms`,
      answers: this.bars(answers, sure),
      again: again && {
        ...verdictOf({ ...again, problem: null }, sure),
        answers: this.bars(again.answers, sure),
        cost: `${again.model}, ${again.tokens} tokens`,
      },
    };
  }

  private bars(answers: Check['answers'], sure: number) {
    return ANSWERS.flatMap(([name, label]) => {
      const value = answers?.[name];
      if (value === undefined) return [];
      return {
        ...{ name, label, percent: Math.round(value * 100) },
        ...{ bad: name !== 'visible' && value >= sure, question: this.facts()?.questions[name] },
      };
    });
  }
}
