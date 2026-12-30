import { eq } from 'drizzle-orm';
import type { Db } from '../db/database.ts';
import { watchedPrints } from '../db/schema.ts';
import { type PrinterStatus, problemOf } from '../printer/printer.ts';
import { fileTitle, type Printers } from './printers.ts';

const LOOK_MS = 30_000;

export type PrintNews = { printer: string; file: string; title: string; body: string };
/** `finished` when all went well. */
export type PrintEnd = PrintNews & { finished: boolean };

type Watched = typeof watchedPrints.$inferSelect;

/**
 * Looks at the printers and tells when a print ends or needs help, also one that was started at the
 * printer itself. What the owner did in slicer is no news.
 */
export class PrintWatch {
  onNews: (news: PrintEnd) => void = () => {};

  constructor(
    private readonly db: Db,
    private readonly printers: Printers,
  ) {
    printers.onControl = (printer, action, file) => {
      if (action === 'stop') this.forget(printer);
      else this.remember({ printer, file, state: action === 'pause' ? 'paused' : 'printing' });
    };
  }

  /** Looks again and again, one look after the other. */
  start(everyMs = LOOK_MS): void {
    const next = async () => {
      await this.look().catch((error) => console.error('Looking at the printers failed:', error));
      setTimeout(next, everyMs).unref();
    };
    next();
  }

  async look(): Promise<void> {
    const printers = await this.printers.list();
    for (const printer of printers) {
      // A printer that is off or out of reach says nothing about its print.
      if (printer.online) this.compare(printer.name, printer.status);
    }
    const names = printers.map(({ name }) => name);
    for (const { printer } of this.db.select().from(watchedPrints).all()) {
      if (!names.includes(printer)) this.forget(printer);
    }
  }

  private compare(printer: string, status: PrinterStatus): void {
    const { state, file } = status;
    const problem = problemOf(status);
    const before = this.find(printer);
    if (state === 'printing' || state === 'paused') {
      if (before?.file === file && before.state === state) return;
      this.remember({ printer, file, state });
      if (state === 'paused' && before?.file === file) {
        const why = problem
          ? `It reports: ${problem}.`
          : 'It is a pause you planned, or the printer needs filament or help.';
        this.tell(before, 'is paused', why);
      }
      return;
    }
    if (!before) return;
    if (state === 'finished')
      this.tell(before, 'is finished', 'Take it off the build plate.', true);
    else if (state === 'failed' || problem) {
      const why = problem ? `The printer reports: ${problem}.` : 'Look at the printer.';
      this.tell(before, 'failed', why);
    }
    // Not when it is busy, which it can be for a moment while it prints.
    else if (state === 'idle' && status.ready) {
      this.tell(before, 'is not printing any more', 'Look at the printer.');
    }
    // Whoever stopped it at the display knows.
    else if (state !== 'stopped') return;
    this.forget(printer);
  }

  private tell({ printer, file }: Watched, what: string, more: string, finished = false): void {
    this.onNews({
      printer,
      file,
      finished,
      title: `${fileTitle(file)} ${what}`,
      body: `${printer}. ${more}`,
    });
  }

  private find(printer: string): Watched | undefined {
    return this.db.select().from(watchedPrints).where(eq(watchedPrints.printer, printer)).get();
  }

  private remember(print: Watched): void {
    this.db
      .insert(watchedPrints)
      .values(print)
      .onConflictDoUpdate({ target: watchedPrints.printer, set: print })
      .run();
  }

  private forget(printer: string): void {
    this.db.delete(watchedPrints).where(eq(watchedPrints.printer, printer)).run();
  }
}
