import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/database.ts';
import { heatedPrinters } from '../db/schema.ts';
import {
  HEATERS,
  type Heat,
  type Heater,
  PrinterError,
  type PrinterStatus,
} from '../printer/printer.ts';
import { actAs, requireOwner } from './actor.ts';
import type { Audit } from './audit.ts';
import { SEAL } from './guard.ts';
import type { Printers } from './printers.ts';
import type { Prints } from './prints.ts';
import { RequestError } from './request-error.ts';

/** How long a heater stays on, so that nobody has to remember it. */
const HEAT_MS = 15 * 60_000;
/** A printer that answers late may still turn the heater on after Seal gave up waiting for it. */
const SETTLE_MS = 2 * 60_000;
const LOOK_MS = 15_000;

/** One heater that Seal turned on, and when it turns it off again. */
export type Heated = typeof heatedPrinters.$inferSelect;
export type HeatingNews = { printer: string; title: string; body: string };

/**
 * Heats a printer that does nothing, for example to change the filament, and turns the heaters off again. When
 * that has to happen is stored, so it survives a restart. A print has its own temperatures and ends it.
 */
export class Heating {
  onNews: (news: HeatingNews) => void = () => {};
  /** Printers whose heaters did not turn off, so that the owner hears about it once. */
  private readonly stuck = new Set<string>();

  constructor(
    private readonly db: Db,
    private readonly printers: Printers,
    private readonly prints: Prints,
    private readonly audit: Audit,
  ) {
    printers.beforeChange = (printer) => this.refuseWhileHot(printer);
    printers.onChanged = (printer, name) => this.follow(printer, name);
  }

  list(): Heated[] {
    return this.db.select().from(heatedPrinters).all();
  }

  /** Turns heaters on. `begin` runs right before anything reaches the printer. */
  heat(
    printer: string,
    heat: Heat,
    { askedBy, begin }: { askedBy?: string; begin?: () => void } = {},
  ): Promise<void> {
    requireOwner();
    return this.prints.inTurn(async () => {
      const { device } = await this.printers.heatable(printer);
      begin?.();
      await device.requireHeat(heat);
      const offAt = new Date(Date.now() + HEAT_MS).toISOString();
      // Before the command: a printer that answers late still has to be turned off later.
      for (const heater of HEATERS) {
        if (heat[heater]) this.put({ printer, heater, target: heat[heater], offAt });
      }
      await this.printers.heat(printer, heat);
      this.audit.add(
        'heater-on',
        `${printer}: ${heatText(heat)}${askedBy ? `, asked by ${askedBy}` : ''}`,
      );
    });
  }

  /**
   * Turns heaters off. Everyone who may use Seal can do that at once, because it only makes a printer safer.
   * Refuses during a print, which needs its heat.
   */
  turnOff(printer: string, heaters: readonly Heater[]): Promise<void> {
    return this.prints.inTurn(async () => {
      const own = this.of(printer).length > 0;
      await this.printers.heat(
        printer,
        Object.fromEntries(heaters.map((heater) => [heater, 0])),
        own,
      );
      this.forget(printer, heaters);
      this.audit.add('heater-off', `${printer}: ${heaters.join(' and ')}`);
    });
  }

  /** Looks again and again, one look after the other. */
  start(everyMs = LOOK_MS): void {
    const next = async () => {
      await this.look().catch((error) => console.error('Looking at the heaters failed:', error));
      setTimeout(next, everyMs).unref();
    };
    next();
  }

  /** Turns off what is due, and forgets heaters that are off or belong to a print by now. */
  async look(): Promise<void> {
    for (const printer of new Set(this.list().map((heated) => heated.printer))) {
      // Not while a print starts, which heats the printer itself.
      await this.prints.inTurn(() => this.lookAt(printer));
    }
  }

  private async lookAt(printer: string): Promise<void> {
    const isDue = () => this.of(printer).filter(({ offAt }) => Date.parse(offAt) <= Date.now());
    try {
      const { device } = await this.printers.get(printer);
      this.compare(printer, await device.status());
      const heaters = isDue().map(({ heater }) => heater);
      if (!heaters.length) return;
      const off = Object.fromEntries(heaters.map((heater) => [heater, 0]));
      await this.printers.heat(printer, off, true);
      const wasStuck = this.stuck.has(printer);
      this.forget(printer, heaters);
      const minutes = HEAT_MS / 60_000;
      const what = `${printer}: ${heaters.join(' and ')}, after ${minutes} minutes`;
      actAs(SEAL, () => this.audit.add('heater-off', what));
      if (wasStuck) {
        this.onNews({
          printer,
          title: `${printer} is not heating any more`,
          body: 'It worked now.',
        });
      }
    } catch (error) {
      if (!(error instanceof PrinterError)) throw error;
      if (!isDue().length || this.stuck.has(printer)) return;
      this.stuck.add(printer);
      const body = `Seal could not turn the heat off and keeps trying. ${error.message}`;
      this.onNews({ printer, title: `Look at ${printer} now`, body });
    }
  }

  private compare(printer: string, status: PrinterStatus): void {
    if (status.state === 'printing' || status.state === 'paused') {
      this.forget(printer, HEATERS);
      return;
    }
    for (const { heater, offAt } of this.of(printer)) {
      const onSince = Date.now() - (Date.parse(offAt) - HEAT_MS);
      // Someone turned it off at the printer. Another temperature stays the business of Seal.
      if (status[heater].target === 0 && onSince > SETTLE_MS) this.forget(printer, [heater]);
    }
  }

  /** With another address Seal could not turn it off. When it is overdue, the owner has to be able to. */
  private refuseWhileHot(printer: string): void {
    if (this.of(printer).some(({ offAt }) => Date.parse(offAt) > Date.now())) {
      throw new RequestError(`Seal heats ${printer} right now. Turn the heat off first`);
    }
  }

  private follow(printer: string, name: string | undefined): void {
    if (name === undefined) this.forget(printer, HEATERS);
    else if (name !== printer) {
      this.db
        .update(heatedPrinters)
        .set({ printer: name })
        .where(eq(heatedPrinters.printer, printer))
        .run();
    }
  }

  private of(printer: string): Heated[] {
    return this.list().filter((heated) => heated.printer === printer);
  }

  private put(heated: Heated): void {
    this.db
      .insert(heatedPrinters)
      .values(heated)
      .onConflictDoUpdate({
        target: [heatedPrinters.printer, heatedPrinters.heater],
        set: heated,
      })
      .run();
  }

  private forget(printer: string, heaters: readonly Heater[]): void {
    for (const heater of heaters) {
      this.db
        .delete(heatedPrinters)
        .where(and(eq(heatedPrinters.printer, printer), eq(heatedPrinters.heater, heater)))
        .run();
    }
    if (!this.of(printer).length) this.stuck.delete(printer);
  }
}

/** Like `nozzle to 220 °C and bed to 60 °C`. */
export function heatText(heat: Heat): string {
  return HEATERS.filter((heater) => heat[heater] !== undefined)
    .map((heater) => `${heater} to ${heat[heater]} °C`)
    .join(' and ');
}
