import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Seal } from '../api/seal';
import { isFileOf } from '../checks/verdict';
import { BalancingSeal, type Mood } from '../mascot/balancing-seal';
import { goesOn } from '../printer/states';
import { Clock } from '../ui/clock';
import { clock, modelTitle } from '../ui/format';

/** What the printer does right now, on every page. */
@Component({
  selector: 'app-now-printing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BalancingSeal, RouterLink],
  template: `
    @if (text(); as text) {
      <a
        routerLink="/printer"
        class="grid grid-cols-[min(6rem,30%)_minmax(0,1fr)] overflow-hidden rounded-2xl bg-background outline-none focus-visible:ring-3 lg:grid-cols-[minmax(0,1fr)]"
      >
        <app-balancing-seal
          class="h-full min-h-14 lg:h-20 lg:min-h-0"
          [mood]="mood()"
          [progress]="progress()"
          [color]="color()"
        />
        <span class="grid min-w-0 grid-cols-[minmax(0,1fr)] content-center gap-0.5 px-3 py-2 lg:py-2.5">
          <span class="flex justify-between gap-2">
            <span class="truncate font-medium">{{ text.title }}</span>
            <span class="whitespace-nowrap tabular-nums">{{ text.share }}</span>
          </span>
          <span class="truncate text-sm text-muted-foreground tabular-nums">{{ text.detail }}</span>
        </span>
      </a>
    }
  `,
})
export class NowPrinting {
  private readonly seal = inject(Seal);
  private readonly clock = inject(Clock);

  /** The printers that work, the one that is done first in front. */
  private readonly working = computed(() =>
    this.seal
      .printers()
      .flatMap((printer) => (printer.online ? [printer.status] : []))
      .filter((s) => s.state === 'printing' || s.state === 'paused' || goesOn(s))
      .sort((a, b) => a.secondsLeft - b.secondsLeft),
  );

  protected readonly progress = computed(() => (this.working()[0]?.progressPercent ?? 0) / 100);
  protected readonly mood = computed((): Mood => {
    const [next] = this.working();
    if (next) return next.state === 'printing' ? 'printing' : 'paused';
    const states = this.seal.printers().map((p) => (p.online ? p.status.state : undefined));
    return states.includes('finished') ? 'finished' : 'calm';
  });
  /** The colour of the spool that the print uses. */
  protected readonly color = computed(() => {
    const [next] = this.working();
    const spool = this.seal
      .spools()
      .find(({ prints }) => prints.some(({ jobId }) => next && isFileOf(next.file, jobId)));
    return spool?.color;
  });

  protected readonly text = computed(() => {
    const [next, ...others] = this.working();
    if (next) {
      const end = clock(new Date(this.clock.now().getTime() + next.secondsLeft * 1000));
      if (others.length) {
        const title = `${others.length + 1} prints running`;
        return { title, share: '', detail: next.secondsLeft ? `Next one done at ${end}` : '' };
      }
      return {
        title: modelTitle(next.file),
        share: `${next.progressPercent} %`,
        detail: goesOn(next)
          ? 'Heating up'
          : next.state === 'paused'
            ? 'Paused'
            : next.secondsLeft
              ? `Done at ${end}`
              : 'Printing',
      };
    }
    const printers = this.seal.printers();
    const [printer] = printers;
    if (!printer) return undefined;
    if (printers.length > 1) {
      const ready = printers.filter((p) => p.online && p.status.ready).length;
      const attention = printers.find(
        (p) => p.online && !p.status.ready && p.status.state !== 'busy',
      );
      return {
        title: `${ready} of ${printers.length} printers ready`,
        share: '',
        detail: attention ? `${attention.name} needs attention` : 'Nothing is printing',
      };
    }
    const detail = !printer.online
      ? 'Not reachable'
      : printer.status.ready
        ? 'Ready'
        : printer.status.state === 'busy'
          ? 'Busy'
          : 'Needs attention';
    return { title: printer.name, share: '', detail };
  });
}
