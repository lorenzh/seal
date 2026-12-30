import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { errorText, Seal, showError } from '../api/seal';
import type { Check, Checks, NewAnswers, Sure } from '../api/types';
import { BackLink } from '../ui/back-link';
import { clock, day, modelTitle } from '../ui/format';
import { RawData } from '../ui/raw-data';
import { ANSWERS, byCamera, isFileOf, isYes, perPhoto, verdictOf } from './verdict';

const REFRESH_MS = 15_000;

/** Every look that Seal took at one print: the photos that were sent and what came back. */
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
                          [class]="answer.bad ? 'bg-destructive' : 'bg-slate'"
                          [style.width.%]="answer.percent"
                        ></span>
                      </dd>
                      @if (seal.developer()) {
                        @if (answer.photos) {
                          <dd class="col-span-full text-sm tabular-nums">Each photo: {{ answer.photos }}</dd>
                        }
                        <dd class="col-span-full text-sm text-muted-foreground">{{ answer.question }}</dd>
                      }
                    </div>
                  }
                </dl>
    </ng-template>
    <div class="pane-bar">
      <app-back-link class="lg:block!" to="/printer/checks" label="All checks" />
      <h1 class="pane-title">{{ title() }}</h1>
      @if (job(); as job) {
        <a hlmBtn variant="outline" [routerLink]="['/jobs', job.id]">Job</a>
      }
    </div>
    <div class="scroll-area">
      <div class="mx-auto grid max-w-4xl grid-cols-[minmax(0,1fr)] px-4 py-5">
        <p class="max-w-prose text-muted-foreground">
          Seal takes more photos than it needs with each camera, keeps the sharpest and asks about each one on its own. For
          a loose part or loose strands one photo is enough. A single strand or a lump has to show in two of the same
          camera, unless you chose one photo for each check. {{ limits() }} Every
          photo is also sent as two enlarged halves.
        </p>
        <p class="mt-3 max-w-prose text-muted-foreground">
          Help to find out how good it is: look at the photos and say what you see. "Needs fixing" means that you
          would go to the printer now, because a part is loose, plastic sticks up or a lump hangs at the nozzle.
          Fine strings between the parts and flat marks on the plate are harmless.
        </p>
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
              @for (camera of check.cameras; track $index) {
                @if (camera.name) {
                  <h3 class="wrap-anywhere">
                    <span class="font-medium">{{ camera.name }}:</span>
                    <span [class]="camera.bad ? 'text-destructive' : 'text-muted-foreground'">&ngsp;{{ camera.text }}</span>
                  </h3>
                }
                @if (camera.photos.length) {
                <div class="flex snap-x gap-2 overflow-x-auto @3xl:grid @3xl:grid-cols-3" role="group" [attr.aria-label]="camera.label">
                  @for (photo of camera.photos; track photo) {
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
              }
              @if (check.answers.length) {
                <ng-container [ngTemplateOutlet]="bars" [ngTemplateOutletContext]="{ $implicit: check.answers }" />
                <div class="flex flex-wrap items-center gap-2" role="group" aria-label="What do you see on the photos?">
                  <span class="basis-full text-muted-foreground">What do you see?</span>
                  @for (option of options; track option.name) {
                    <button
                      hlmBtn
                      class="px-3"
                      [variant]="check.trouble === option.trouble ? 'secondary' : 'outline'"
                      [attr.aria-pressed]="check.trouble === option.trouble"
                      (click)="rate(check.id, check.trouble === option.trouble ? null : option.trouble)"
                    >
                      {{ option.name }}
                    </button>
                  }
                </div>
              }
              @if (seal.developer() && check.cost) {
                <p class="font-mono text-sm text-muted-foreground wrap-anywhere">{{ check.cost }}</p>
              }
              <app-raw-data label="Raw answer" [value]="check.raw" />
              @if (seal.developer() && check.photos) {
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
                Seal has not looked at this print.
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
  /** From the address: the file on the printer. Empty for checks without a print. */
  readonly file = input('', { transform: (file: string | undefined) => file ?? '' });

  protected readonly seal = inject(Seal);
  protected readonly options = [
    { name: 'Nothing', trouble: 'no' },
    { name: 'Harmless', trouble: 'harmless' },
    { name: 'Needs fixing', trouble: 'yes' },
    { name: 'Cannot tell', trouble: 'unclear' },
  ] as const;
  /** Everything that was loaded so far, the newest first. */
  protected readonly entries = signal<Check[]>([]);
  private readonly facts = signal<Pick<Checks, 'questions' | 'sure'> | undefined>(undefined);
  /** The check that is asked about again, and what came back. Only until the page is left. */
  protected readonly asking = signal('');
  private readonly again = signal<Record<string, NewAnswers>>({});
  protected readonly more = signal(false);
  protected readonly problem = signal('');
  protected readonly loaded = computed(() => !!this.facts());
  protected readonly limits = computed(() => {
    const { sure } = this.facts() ?? {};
    const percent = (value: number) => `${Math.round(value * 100)} %`;
    return (
      sure &&
      `A yes starts at ${percent(sure.loose)} for a loose part, ${percent(sure.tangle)} for loose strands and ${percent(sure.strand)} for the rest.`
    );
  });
  protected readonly checks = computed(() => this.entries().map((check) => this.describe(check)));
  protected readonly title = computed(() => modelTitle(this.file()) || 'Tried without a print');
  /** The job that was printed, unless it is deleted by now. */
  protected readonly job = computed(() =>
    this.seal.jobs().find(({ id }) => isFileOf(this.file(), id)),
  );

  constructor() {
    effect(() => {
      this.file();
      untracked(() => {
        this.entries.set([]);
        this.facts.set(undefined);
        this.load();
      });
    });
    const timer = setInterval(() => !document.hidden && this.load(), REFRESH_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected async load(before?: string): Promise<void> {
    const file = this.file();
    try {
      const { entries, more, ...facts } = await this.seal.checks(file, before);
      // Another print is open by now.
      if (file !== this.file()) return;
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
      const { raw, ...rated } = await this.seal.rateCheck(id, trouble);
      this.merge([{ ...rated, raw: this.seal.developer() ? raw : null }]);
    } catch (error) {
      showError(error);
    }
  }

  protected async askAgain(id: string): Promise<void> {
    this.asking.set(id);
    try {
      const answers = await this.seal.askAgain(id);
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
    const { sure } = this.facts() ?? {};
    const again = this.again()[check.id];
    const { id, at, printer, layer, answers, trouble, raw, reported } = check;
    const about = [
      printer,
      layer ? `layer ${layer}` : '',
      reported ? 'you got a notification' : '',
    ];
    return {
      ...{ id, trouble, raw, ...verdictOf(check, sure) },
      when: `${day(at)}, ${clock(new Date(at))}`,
      about: about.filter(Boolean).join(', '),
      photos: check.photos,
      cameras: byCamera(check, sure).map(({ numbers, ...camera }) => ({
        ...camera,
        label: `Photos that were sent${camera.name && `, ${camera.name}`}`,
        photos: numbers.map((number) => `/api/inspections/${id}/photos/${number}`),
      })),
      cost: check.model && `${check.model}, ${check.tokens} tokens, ${check.milliseconds} ms`,
      answers: this.bars(answers, sure, raw),
      again: again && {
        ...verdictOf({ ...again, problem: null }, sure),
        answers: this.bars(again.answers, sure, again.raw),
        cost: `${again.model}, ${again.tokens} tokens`,
      },
    };
  }

  private bars(answers: Check['answers'], sure: Sure | undefined, raw: unknown) {
    return ANSWERS.flatMap(([name, label]) => {
      const value = answers?.[name];
      if (!answers || value === undefined) return [];
      return {
        ...{ name, label, percent: Math.round(value * 100) },
        photos: perPhoto(raw, name)
          .map((percent) => `${percent} %`)
          .join(', '),
        ...{ bad: isYes(answers, name, sure), question: this.facts()?.questions[name] },
      };
    });
  }
}
