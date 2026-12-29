import {
  type Control,
  checkPosition,
  type Position,
  requireControl,
  requireReady,
} from '../printer/printer.ts';
import type { Audit } from './audit.ts';
import { fileTitle, type Printers } from './printers.ts';
import type { Prints } from './prints.ts';
import { RequestError } from './request-error.ts';
import { type Asked, Requests } from './requests.ts';

/** Shorter than for a print, because a printer that works changes all the time. */
const OPEN_MS = 10 * 60 * 1000;

export type ControlRequest = { printer: string } & (
  | { action: Control /** What printed when the agent asked. */; file: string }
  | { action: 'move'; position: Position }
);
export type AskedControl = ControlRequest & Asked;

const DOES: Record<Control, string> = { pause: 'Pause', resume: 'Resume', stop: 'Stop' };

/** What agents ask to do with a printer besides printing. Only the owner can let it happen. */
export class ControlRequests extends Requests<ControlRequest> {
  constructor(
    private readonly printers: Printers,
    private readonly prints: Prints,
    audit: Audit,
  ) {
    super(audit, OPEN_MS, {
      asked: 'control-asked',
      refused: 'control-refused',
      tool: 'control_printer',
    });
  }

  /** Refuses at once what the printer cannot do now. */
  async ask(
    printer: string,
    action: ControlRequest['action'],
    position?: Position,
  ): Promise<AskedControl> {
    if ((action === 'move') !== (position !== undefined)) {
      throw new RequestError('Pass a position to move, and only then');
    }
    if (position) checkPosition(position, await this.printers.moveRange(printer));
    const status = await (await this.printers.get(printer)).device.status();
    if (action === 'move') {
      requireReady(status);
      const { x, y, z } = position as Position;
      const title = `Move the head of ${printer} to X ${x}, Y ${y}, Z ${z}`;
      return this.add({ printer, action, position: { x, y, z } }, title);
    }
    requireControl(action, status);
    const title = `${DOES[action]} ${fileTitle(status.file)} on ${printer}`;
    return this.add({ printer, action, file: status.file }, title);
  }

  confirm(id: string): Promise<void> {
    const carryOut = () =>
      this.carryOut(id, async (asked, begin) => {
        begin();
        if (asked.action === 'move') {
          await this.printers.move(asked.printer, asked.position, asked.agent);
        } else {
          await this.printers.control(asked.printer, asked.action, asked.file, asked.agent);
        }
      });
    // A move and the start of a print must not both find the printer ready. A stop waits for nobody.
    return this.requireWaiting(id).action === 'move' ? this.prints.inTurn(carryOut) : carryOut();
  }
}
