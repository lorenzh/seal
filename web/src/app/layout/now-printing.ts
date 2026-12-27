import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Slicer } from '../api/slicer';
import { Daylight } from '../sky/daylight';
import { SkyStrip } from '../sky/sky-strip';
import { clock, modelTitle } from '../ui/format';

/** What the printer does right now, on every page. */
@Component({
  selector: 'app-now-printing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, SkyStrip],
  template: `
    @if (text(); as text) {
      <a
        routerLink="/printer"
        class="grid grid-cols-[min(6rem,30%)_minmax(0,1fr)] overflow-hidden rounded-2xl bg-background outline-none focus-visible:ring-3 lg:grid-cols-[minmax(0,1fr)]"
      >
        <app-sky-strip class="h-full min-h-14 lg:h-16 lg:min-h-0" [progress]="progress()" />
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
  private readonly slicer = inject(Slicer);
  private readonly daylight = inject(Daylight);

  /** The printer that works, or else the first one. */
  private readonly printer = computed(() => {
    const printers = this.slicer.printers();
    return printers.find((p) => p.online && p.status.state === 'printing') ?? printers[0];
  });

  protected readonly progress = computed(() => {
    const printer = this.printer();
    return printer?.online && ['printing', 'paused'].includes(printer.status.state)
      ? printer.status.progressPercent / 100
      : undefined;
  });

  protected readonly text = computed(() => {
    const printer = this.printer();
    if (!printer) return undefined;
    if (!printer.online) return { title: printer.name, share: '', detail: 'Not reachable' };
    const { state, file, progressPercent, secondsLeft, ready } = printer.status;
    if (this.progress() !== undefined) {
      const end = new Date(this.daylight.now().getTime() + secondsLeft * 1000);
      return {
        title: modelTitle(file),
        share: `${progressPercent} %`,
        detail: state === 'paused' ? 'Paused' : `Done at ${clock(end)}`,
      };
    }
    return { title: printer.name, share: '', detail: ready ? 'Ready' : 'Needs attention' };
  });
}
