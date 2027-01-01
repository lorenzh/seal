import { eq } from 'drizzle-orm';
import type { Db } from '../db/database.ts';
import { guardedPrints } from '../db/schema.ts';
import { PrinterError, type PrinterStatus } from '../printer/printer.ts';
import { type Agent, actAs, currentActor, requireOwner } from './actor.ts';
import type { Audit } from './audit.ts';
import type { PrintNews } from './print-watch.ts';
import { fileTitle, type Printers } from './printers.ts';
import { RequestError } from './request-error.ts';

/** How long the owner has to answer before a paused print is stopped, so that no hot nozzle stays alone. */
const ANSWER_MS = 10 * 60_000;
/** A print that goes on this long after the pause was resumed, or the pause never worked. */
const RESUMED_MS = 60_000;
const LOOK_MS = 15_000;
const LONGEST_REASON = 200;

/** For what Seal does on its own. */
export const SEAL: Agent = { id: 'seal', name: 'Seal' };

type Stored = typeof guardedPrints.$inferSelect;
type Print = Pick<Stored, 'printer' | 'file'>;
export type Guarded = {
  printer: string;
  file: string;
  /** Whether agents may pause it. Otherwise it is here because the monitoring paused it. */
  forAgents: boolean;
  /** Set once someone used it. */
  paused?: { at: string; by: string; reason: string; stopsAt: string };
};

/**
 * The emergency pause. The owner turns it on for one print. From then on an agent may pause exactly this
 * print without asking, and so may the print monitoring. They can do nothing else with it, and a later print
 * needs a new yes. The owner can also let the monitoring pause every print, in the settings.
 */
export class Guard {
  onNews: (news: PrintNews) => void = () => {};
  /** Prints whose stop failed, so that the owner hears about it once. */
  private readonly stuck = new Set<string>();

  constructor(
    private readonly db: Db,
    private readonly printers: Printers,
    private readonly audit: Audit,
  ) {
    printers.onAnswer = (printer, file) => {
      const print = this.find(printer);
      if (print?.pausedAt && print.file === file) this.release(print);
    };
    printers.onChanged((printer, name) => {
      if (name !== undefined) this.stuck.delete(name);
      if (this.stuck.delete(printer) && name !== undefined) this.stuck.add(name);
    });
  }

  list(): Guarded[] {
    return this.stored().map(({ printer, file, forAgents, pausedAt, pausedBy, reason }) => ({
      ...{ printer, file, forAgents },
      ...(pausedAt && {
        paused: {
          ...{ at: pausedAt, by: pausedBy ?? '', reason: reason ?? '' },
          stopsAt: new Date(Date.parse(pausedAt) + ANSWER_MS).toISOString(),
        },
      }),
    }));
  }

  /** Whether the owner turned the emergency pause on for this print. */
  isOn(printer: string, file: string): boolean {
    const print = this.find(printer);
    return !!print?.forAgents && print.file === file;
  }

  /** `file` is the print that the owner sees. */
  async turnOn(printer: string, file: string): Promise<void> {
    requireOwner();
    const { state, file: now } = await (await this.printers.get(printer)).device.status();
    if (now !== file || !['printing', 'paused', 'busy'].includes(state)) {
      throw new RequestError('This print does not run any more');
    }
    this.begin(printer, file);
  }

  /** For a print that has just started. */
  begin(printer: string, file: string): void {
    requireOwner();
    this.put({ printer, file, forAgents: true });
    this.audit.add('guard-on', `${fileTitle(file)} on ${printer}`);
  }

  /** Also keeps a paused print from being stopped. */
  turnOff(printer: string): void {
    requireOwner();
    const print = this.find(printer);
    if (!print) return;
    this.forget(printer);
    if (print.forAgents || print.pausedAt)
      this.audit.add('guard-off', `${fileTitle(print.file)} on ${printer}`);
  }

  /** Pauses the print at once. Only while the owner allows it for this print. */
  async pause(printer: string, why: string): Promise<Guarded> {
    const agent = currentActor();
    if (!agent || agent === 'owner') throw new Error('The owner pauses without this');
    const reason = why.replace(/\s+/g, ' ').trim().slice(0, LONGEST_REASON);
    if (!reason) throw new RequestError('Say what is wrong with the print');
    const { device } = await this.printers.get(printer);
    const status = await device.status();
    const print = this.find(printer);
    if (!print?.forAgents || print.file !== status.file) {
      throw new RequestError(
        'Nothing was paused. The emergency pause is off for this print, and only the user can turn it on. Tell them at once what you see, and ask with control_printer',
      );
    }
    if (status.state === 'paused') {
      const [paused] = this.list().filter((guarded) => guarded.printer === printer);
      if (paused?.paused) return paused;
      throw new RequestError('The print is paused already');
    }

    await this.halt(print, agent, reason);
    return {
      ...{ printer, file: print.file, forAgents: true },
      ...this.list().find((g) => g.printer === printer),
    };
  }

  /**
   * For the print monitoring, which knows whether the owner lets it pause this print. Does nothing when the
   * print is not running any more. With `again` the owner knows already that an earlier pause failed, so
   * another failure is no news.
   */
  async pauseByMonitoring(
    printer: string,
    file: string,
    reason: string,
    again = false,
  ): Promise<boolean> {
    const { device } = await this.printers.get(printer);
    const status = await device.status().catch((error) => {
      if (!again) this.tellNotPaused({ printer, file }, SEAL, reason, error);
      throw error;
    });
    if (status.file !== file || status.state !== 'printing') return false;
    const known = this.find(printer);
    const forAgents = known?.file === file && known.forAgents;
    await this.halt(this.put({ printer, file, forAgents }), SEAL, reason, again);
    return true;
  }

  private async halt(print: Stored, by: Agent, reason: string, again = false): Promise<void> {
    const { printer, file } = print;
    const title = fileTitle(file);
    try {
      await this.printers.halt(printer, 'pause', file, () =>
        // Before the command: a printer that answers late still has to be stopped later.
        this.change(printer, {
          ...{ pausedAt: new Date().toISOString(), pausedBy: by.name },
          ...{ pausedLayer: null, reason },
        }),
      );
    } catch (error) {
      if (!again) this.tellNotPaused(print, by, reason, error);
      throw error;
    }
    actAs(by, () => this.audit.add('guard-paused', `${title} on ${printer}: ${reason}`));
    const minutes = ANSWER_MS / 60_000;
    this.tell(
      print,
      `${title} is paused`,
      `${by.name} sees: ${reason}. Seal stops the print in ${minutes} minutes when you do not answer.`,
    );
  }

  /** Looks again and again, one look after the other. */
  start(everyMs = LOOK_MS): void {
    const next = async () => {
      await this.look().catch((error) => console.error('Looking after the prints failed:', error));
      setTimeout(next, everyMs).unref();
    };
    next();
  }

  /** Stops what the owner did not answer to, and forgets prints that are over. */
  async look(): Promise<void> {
    for (const print of this.stored()) {
      let status: PrinterStatus;
      try {
        status = await (await this.printers.get(print.printer)).device.status();
      } catch (error) {
        // The owner removed it. A printer that is off says nothing about its print.
        if (error instanceof RequestError) this.forget(print.printer);
        continue;
      }
      await this.compare(print, status);
    }
  }

  private async compare(
    print: Stored,
    { state, file, ready, layer }: PrinterStatus,
  ): Promise<void> {
    // The owner may have changed it while the printer answered.
    if (!Bun.deepEquals(this.find(print.printer), print)) return;
    if (file !== print.file || (ready && state !== 'busy')) {
      this.forget(print.printer);
      return;
    }
    if (!print.pausedAt) return;
    const since = Date.now() - Date.parse(print.pausedAt);
    if (state === 'printing' && since > RESUMED_MS) return this.release(print);
    if (state === 'paused') {
      if (print.pausedLayer === null) this.change(print.printer, { pausedLayer: layer });
      // It went on while Seal was off or could not reach the printer, and this is another pause.
      else if (layer > print.pausedLayer) return this.release(print);
    }
    if (state === 'paused' && since >= ANSWER_MS) await this.stop(print);
  }

  /** The owner answered. That does not let agents pause a print that only the monitoring paused. */
  private release(print: Stored): void {
    if (print.forAgents) this.put(print);
    else this.forget(print.printer);
  }

  private async stop(print: Stored): Promise<void> {
    const title = fileTitle(print.file);
    try {
      await this.printers.halt(print.printer, 'stop', print.file);
    } catch (error) {
      if (!(error instanceof PrinterError)) throw error;
      if (!this.stuck.has(print.printer)) {
        this.stuck.add(print.printer);
        this.tell(print, `Look at ${title} now`, `Seal could not stop it. ${error.message}`);
      }
      return;
    }
    this.forget(print.printer);
    actAs(SEAL, () =>
      this.audit.add('guard-stopped', `${title} on ${print.printer}: ${print.reason}`),
    );
    this.tell(print, `${title} is stopped`, `Nobody answered. The reason was: ${print.reason}.`);
  }

  private tellNotPaused(print: Print, by: Agent, reason: string, error: unknown): void {
    const problem = error instanceof PrinterError ? error.message : 'The pause failed';
    this.tell(
      print,
      `Look at ${fileTitle(print.file)} now`,
      `${by.name} sees: ${reason}. Seal could not pause it. ${problem}`,
    );
  }

  private tell({ printer, file }: Print, title: string, more: string): void {
    this.onNews({ printer, file, title, body: `${printer}. ${more}` });
  }

  private stored(): Stored[] {
    return this.db.select().from(guardedPrints).all();
  }

  /** Remembers a print that nobody paused yet. */
  private put({
    printer,
    file,
    forAgents,
  }: Pick<Stored, 'printer' | 'file' | 'forAgents'>): Stored {
    const print = {
      ...{ printer, file, forAgents },
      ...{ pausedAt: null, pausedBy: null, pausedLayer: null, reason: null },
    };
    this.db
      .insert(guardedPrints)
      .values(print)
      .onConflictDoUpdate({ target: guardedPrints.printer, set: print })
      .run();
    return print;
  }

  private find(printer: string): Stored | undefined {
    return this.db.select().from(guardedPrints).where(eq(guardedPrints.printer, printer)).get();
  }

  private change(printer: string, details: Partial<Stored>): void {
    this.db.update(guardedPrints).set(details).where(eq(guardedPrints.printer, printer)).run();
  }

  private forget(printer: string): void {
    this.stuck.delete(printer);
    this.db.delete(guardedPrints).where(eq(guardedPrints.printer, printer)).run();
  }
}
