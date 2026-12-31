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
  /** Printers with a look on its way, which can wait for an upload to that printer. */
  private readonly looking = new Set<string>();
  /** When what has this `offAt` has to be off, on a clock that nobody can set. Only since the last restart. */
  private readonly deadlines = new Map<string, number>();

  constructor(
    private readonly db: Db,
    private readonly printers: Printers,
    private readonly prints: Prints,
    private readonly audit: Audit,
    private readonly uptime = () => performance.now(),
  ) {
    printers.beforeChange = (printer) => this.refuseWhileHot(printer);
    printers.onChanged = (printer, name) => this.follow(printer, name);
    // Not only at the next look: a pause and a resume in between would look like the heat of Seal.
    prints.onStarted = (printer) => this.forget(printer, HEATERS);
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
    return this.prints.inTurn(printer, async () => {
      const { device } = await this.printers.heatable(printer);
      begin?.();
      await device.requireHeat(heat);
      const offAt = new Date(Date.now() + HEAT_MS).toISOString();
      this.deadlines.set(offAt, this.uptime() + HEAT_MS);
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
    return this.prints.inTurn(printer, async () => {
      const { done, problem } = await this.cool(printer, heaters);
      if (done.length) this.audit.add('heater-off', `${printer}: ${done.join(' and ')}`);
      if (problem) throw problem;
    });
  }

  /** One after the other, so that a heater that cannot turn off does not keep the other one on. */
  private async cool(
    printer: string,
    heaters: readonly Heater[],
  ): Promise<{ done: Heater[]; problem?: unknown }> {
    const done: Heater[] = [];
    let problem: unknown;
    for (const heater of heaters) {
      try {
        await this.printers.heat(printer, { [heater]: 0 }, this.targetsOf(printer));
        this.forget(printer, [heater]);
        done.push(heater);
      } catch (error) {
        problem ??= error;
      }
    }
    return { done, problem };
  }

  /** Looks again and again. A printer that takes long does not keep the others waiting. */
  start(everyMs = LOOK_MS): void {
    const look = () =>
      this.look().catch((error) => console.error('Looking at the heaters failed:', error));
    look();
    setInterval(look, everyMs).unref();
  }

  /** Turns off what is due, and forgets heaters that are off or belong to a print by now. */
  async look(): Promise<void> {
    const hot = new Set(this.list().map((heated) => heated.printer));
    await Promise.all(
      [...hot.difference(this.looking)].map(async (printer) => {
        this.looking.add(printer);
        try {
          // Not while a print starts, which heats the printer itself.
          await this.prints.inTurn(printer, () => this.lookAt(printer));
        } finally {
          this.looking.delete(printer);
        }
      }),
    );
  }

  private async lookAt(printer: string): Promise<void> {
    if (!this.printers.has(printer)) return this.forget(printer, HEATERS);
    const due = () => this.of(printer).filter((heated) => this.isDue(heated));
    try {
      const { device } = await this.printers.get(printer);
      this.compare(printer, await device.status());
      const heaters = due().map(({ heater }) => heater);
      if (!heaters.length) return;
      const wasStuck = this.stuck.has(printer);
      const { done, problem } = await this.cool(printer, heaters);
      const minutes = HEAT_MS / 60_000;
      const what = `${printer}: ${done.join(' and ')}, after ${minutes} minutes`;
      if (done.length) actAs(SEAL, () => this.audit.add('heater-off', what));
      if (problem) throw problem;
      if (wasStuck) {
        this.onNews({
          printer,
          title: `${printer} is not heating any more`,
          body: 'It worked now.',
        });
      }
    } catch (error) {
      const known = error instanceof PrinterError || error instanceof RequestError;
      if (!known) console.error(`Looking at the heaters of ${printer} failed:`, error);
      if (!due().length || this.stuck.has(printer)) return;
      this.stuck.add(printer);
      const reason = known ? ` ${error.message}` : '';
      const body = `Seal could not turn the heat off and keeps trying.${reason}`;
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

  /**
   * With another address Seal could not turn it off, and what is on its way would go on under the old name. When it
   * is overdue, the owner has to be able to.
   */
  private refuseWhileHot(printer: string): void {
    if (this.prints.isBusy(printer)) {
      throw new RequestError(
        `Seal does something with ${printer} right now. Try again when it is done`,
      );
    }
    if (this.of(printer).some((heated) => !this.isDue(heated))) {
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
      if (this.stuck.delete(printer)) this.stuck.add(name);
    }
  }

  private isDue({ offAt }: Heated): boolean {
    const deadline = this.deadlines.get(offAt);
    if (deadline !== undefined) return deadline <= this.uptime();
    const left = Date.parse(offAt) - Date.now();
    // Further away than it can be: the clock went back while Seal was off.
    return left <= 0 || left > HEAT_MS;
  }

  private of(printer: string): Heated[] {
    return this.list().filter((heated) => heated.printer === printer);
  }

  private targetsOf(printer: string): Heat {
    return Object.fromEntries(this.of(printer).map(({ heater, target }) => [heater, target]));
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
    const used = new Set(this.list().map(({ offAt }) => offAt));
    for (const offAt of this.deadlines.keys()) if (!used.has(offAt)) this.deadlines.delete(offAt);
  }
}

/** Like `nozzle to 220 °C and bed to 60 °C`. */
export function heatText(heat: Heat): string {
  return HEATERS.filter((heater) => heat[heater] !== undefined)
    .map((heater) => `${heater} to ${heat[heater]} °C`)
    .join(' and ');
}
