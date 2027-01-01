import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { Router } from '@angular/router';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import type { Proof } from '../api/login';
import { Seal } from '../api/seal';
import type { AskedControl } from '../api/types';
import { CameraView } from '../printer/camera-view';
import { BackLink } from '../ui/back-link';
import { clock, modelTitle } from '../ui/format';
import { ProofForm } from './proof-form';

const ANSWERED: Record<Exclude<AskedControl['state'], 'waiting'>, string> = {
  starting: 'The printer is getting this command.',
  started: 'You confirmed this. The printer does it.',
  refused: 'You refused this.',
  expired: 'This request is too old. The agent has to ask again.',
  failed: 'It did not work.',
};
const ACTIONS: Record<
  AskedControl['action'],
  { name: string; busy: string; refuse: string; done: string; note: string }
> = {
  pause: {
    ...{ name: 'Pause print', busy: 'Pausing', refuse: 'Do not pause', done: 'The print pauses' },
    note: 'The head moves away and the nozzle cools down until you resume the print.',
  },
  resume: {
    ...{ name: 'Resume print', busy: 'Resuming', refuse: 'Do not resume' },
    done: 'The print goes on',
    note: 'The nozzle heats up first. Keep your hands out of the printer.',
  },
  stop: {
    ...{ name: 'Stop print', busy: 'Stopping', refuse: 'Do not stop', done: 'The print stops' },
    note: 'It cannot go on after that. The spool was charged for the whole print, so correct its weight.',
  },
  move: {
    ...{ name: 'Move head', busy: 'Moving', refuse: 'Do not move', done: 'The head moves' },
    note: 'When the printer does not know its position it homes first, down to the middle of the plate.',
  },
  heat: {
    ...{ name: 'Heat', busy: 'Heating', refuse: 'Do not heat', done: 'The printer heats up' },
    note: 'Seal turns it off after 15 minutes, and you can do that earlier on the Printers page. Keep your hands off the nozzle and the bed.',
  },
};

/** An agent wants to do something with a printer. Only the owner can let it, and has to prove that they are here. */
@Component({
  selector: 'app-control-request-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLink, CameraView, HlmCheckbox, ProofForm],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <div class="pane-bar">
      <app-back-link to="/printer" label="Printers" />
      <h1 class="pane-title">Printer request</h1>
    </div>
    <div class="scroll-area">
      <div class="mx-auto grid max-w-md grid-cols-[minmax(0,1fr)] gap-5 px-4 py-5">
        @if (asked(); as asked) {
          <h2 class="text-xl font-semibold tracking-tight wrap-anywhere">
            {{ asked.agent }} wants to {{ wish() }}
          </h2>
          @if (cameras().length) {
            <app-camera-view rounded [printer]="asked.printer" [cameras]="cameras()" />
          }
          <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 tabular-nums [&_dd]:text-right [&_dd]:wrap-anywhere">
            <dt class="text-muted-foreground">Printer</dt>
            <dd>{{ asked.printer }}</dd>
            @if (asked.position; as to) {
              <dt class="text-muted-foreground">To</dt>
              <dd>{{ place(to) }} mm</dd>
            }
            @for (heater of heaters(); track heater.name) {
              <dt class="text-muted-foreground">{{ heater.name }}</dt>
              <dd>{{ heater.degrees }} °C</dd>
            }
            <dt class="text-muted-foreground">Asked at</dt>
            <dd>{{ time(asked.askedAt) }}</dd>
          </dl>
          @if (asked.state !== 'waiting') {
            <p role="status">{{ answered[asked.state] }}</p>
            @if (asked.problem) {
              <p class="text-destructive wrap-anywhere">{{ asked.problem }}</p>
            }
          } @else {
            <p>{{ action().note }}</p>
            @if (asked.action === 'move') {
              <label class="flex min-h-11 items-center gap-3">
                <hlm-checkbox [checked]="free()" (checkedChange)="free.set($event)" />
                <span class="min-w-0 wrap-anywhere">The plate is empty and nothing is in the way</span>
              </label>
            }
            <app-proof-form
              [action]="action()"
              [request]="asked.id"
              [allowed]="asked.action !== 'move' || free()"
              [confirm]="confirm"
              [refuse]="refuse"
            />
          }
        } @else if (seal.askedControls.known()) {
          <p>This request is gone. The agent has to ask again.</p>
        }
      </div>
    </div>
  `,
})
export class ControlRequestPage {
  readonly id = input.required<string>();
  protected readonly seal = inject(Seal);
  private readonly router = inject(Router);
  protected readonly answered = ANSWERED;
  /** Counts for this request only. Another one opens in the same page. */
  protected readonly free = linkedSignal({ source: this.id, computation: () => false });

  protected readonly asked = computed(() =>
    this.seal.askedControls().requests.find(({ id }) => id === this.id()),
  );
  protected readonly action = computed(() => ACTIONS[this.asked()?.action ?? 'pause']);
  protected readonly wish = computed(() => {
    const asked = this.asked();
    if (asked?.file) return `${asked.action} ${modelTitle(asked.file)}`;
    if (asked?.action !== 'heat') return 'move the head';
    return `heat the ${Object.keys(asked.heat ?? {}).join(' and the ')}`;
  });
  protected readonly heaters = computed(() => {
    const { nozzle, bed } = this.asked()?.heat ?? {};
    return [
      { name: 'Nozzle', degrees: nozzle },
      { name: 'Bed', degrees: bed },
    ].filter(({ degrees }) => degrees !== undefined);
  });
  protected readonly cameras = computed(() => {
    const printer = this.seal.printers().find(({ name }) => name === this.asked()?.printer);
    return printer?.online ? printer.status.cameras : [];
  });

  protected place(to: NonNullable<AskedControl['position']>): string {
    return (['x', 'y', 'z'] as const)
      .filter((axis) => to[axis] !== undefined)
      .map((axis) => `${axis.toUpperCase()} ${to[axis]}`)
      .join(', ');
  }

  protected time(date: string): string {
    return clock(new Date(date));
  }

  protected readonly confirm = async (proof: Proof): Promise<void> => {
    const { done } = this.action();
    await this.seal.confirmControl(this.id(), proof);
    toast.success(done);
    await this.router.navigateByUrl('/printer');
  };
  protected readonly refuse = () => this.seal.refuseControl(this.id());
}
