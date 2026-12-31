import type { Audit } from './audit.ts';
import { type PrintRequest, type Prints, printTitle, type StartedPrint } from './prints.ts';
import { type Asked, Requests } from './requests.ts';

const OPEN_MS = 30 * 60 * 1000;

export type AskedPrint = PrintRequest & Asked;

/** Prints that agents ask for. Only the owner can start them. */
export class PrintRequests extends Requests<PrintRequest> {
  constructor(
    private readonly prints: Prints,
    audit: Audit,
  ) {
    super(audit, OPEN_MS, {
      asked: 'print-asked',
      refused: 'print-refused',
      tool: 'start_print',
    });
  }

  async ask({ jobId, printer, spoolId }: PrintRequest): Promise<AskedPrint> {
    const request = { jobId, printer, spoolId };
    return this.add(request, printTitle(await this.prints.check(request)));
  }

  /** Starts the print. When the printer is not ready, the request keeps waiting. */
  async confirm(id: string, guarded = false): Promise<StartedPrint> {
    return this.prints.startInTurn(this.requireWaiting(id).printer, () =>
      this.carryOut(id, ({ jobId, printer, spoolId, agent }, begin) =>
        this.prints.print({ jobId, printer, spoolId }, { askedBy: agent, guarded }, begin),
      ),
    );
  }
}
