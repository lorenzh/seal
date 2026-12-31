import {
  type Control,
  checkMove,
  HEATERS,
  type Heat,
  type Heater,
  type Place,
  requireControl,
} from '../printer/printer.ts';
import type { Audit } from './audit.ts';
import { type Heating, heatText } from './heating.ts';
import { fileTitle, type Printers, placeText } from './printers.ts';
import type { Prints } from './prints.ts';
import { type Asked, Requests } from './requests.ts';

/** Shorter than for a print, because a printer that works changes all the time. */
const OPEN_MS = 10 * 60 * 1000;

export type ControlRequest = { printer: string } & (
  | { action: Control /** What printed when the agent asked. */; file: string }
  | { action: 'move'; position: Place }
  | { action: 'heat'; heat: Heat }
);
export type AskedControl = ControlRequest & Asked;

const DOES: Record<Control, string> = { pause: 'Pause', resume: 'Resume', stop: 'Stop' };

/**
 * What agents ask to do with a printer besides printing. Only the owner can let it happen. Every method refuses
 * at once what the printer cannot do now.
 */
export class ControlRequests extends Requests<ControlRequest> {
  constructor(
    private readonly printers: Printers,
    private readonly prints: Prints,
    private readonly heating: Heating,
    audit: Audit,
  ) {
    super(audit, OPEN_MS, {
      asked: 'control-asked',
      refused: 'control-refused',
      tool: 'the same tool',
    });
  }

  async ask(printer: string, action: Control): Promise<AskedControl> {
    const status = await (await this.printers.get(printer)).device.status();
    requireControl(action, status);
    const title = `${DOES[action]} ${fileTitle(status.file)} on ${printer}`;
    return this.add({ printer, action, file: status.file }, title);
  }

  /** An axis that is left out stays where it is. */
  async askToMove(printer: string, position: Place): Promise<AskedControl> {
    const range = await this.printers.moveRange(printer);
    checkMove(position, range, await (await this.printers.get(printer)).device.status());
    const title = `Move the head of ${printer} to ${placeText(position)}`;
    return this.add({ printer, action: 'move', position }, title);
  }

  /**
   * Turns off at once what has 0, because that needs no yes, and asks for the rest. A heater that is left out
   * stays as it is. Without a rest there is no request.
   */
  async askToHeat(
    printer: string,
    wanted: Heat,
  ): Promise<{ turnedOff: Heater[]; asked?: AskedControl }> {
    const { device } = await this.printers.heatable(printer);
    const off = HEATERS.filter((heater) => wanted[heater] === 0);
    const heat = Object.fromEntries(
      HEATERS.filter((heater) => wanted[heater]).map((heater) => [heater, wanted[heater]]),
    ) as Heat;
    const more = Object.keys(heat).length > 0;
    // All of it, before any of it happens.
    if (more || !off.length) await device.requireHeat(wanted);
    if (off.length) await this.heating.turnOff(printer, off);
    if (!more) return { turnedOff: off };
    const title = `Heat ${printer}: ${heatText(heat)}`;
    return { turnedOff: off, asked: this.add({ printer, action: 'heat', heat }, title) };
  }

  confirm(id: string): Promise<void> {
    const { action, printer } = this.requireWaiting(id);
    return action === 'move'
      ? // A move and the start of a print must not both find the printer ready. A stop waits for nobody.
        this.prints.inTurn(printer, () => this.do(id))
      : this.do(id);
  }

  private do(id: string): Promise<void> {
    return this.carryOut(id, async (asked, begin) => {
      const { printer, agent } = asked;
      if (asked.action === 'heat') {
        // It takes its turn itself.
        await this.heating.heat(printer, asked.heat, { askedBy: agent, begin });
        return;
      }
      begin();
      if (asked.action === 'move') await this.printers.move(printer, asked.position, agent);
      else await this.printers.control(printer, asked.action, asked.file, agent);
    });
  }
}
