import { requirePrintRight } from './actor.ts';
import type { Audit } from './audit.ts';
import type { Jobs } from './jobs.ts';
import type { Printers } from './printers.ts';
import type { Profiles } from './profiles.ts';
import { RequestError } from './request-error.ts';
import type { Spool, Spools } from './spools.ts';

const CONFIRMATION_MS = 30 * 60 * 1000;

export type PrintRequest = { jobId: string; printer: string; spoolId: string };

export type PrintPlan = {
  started: false;
  /** What the user has to agree to. */
  question: string;
  confirmationCode: string;
};

export type StartedPrint = { started: true; printer: string; file: string; spool: Spool };

/**
 * Starts prints in two steps. The first call checks everything and returns a question with a code,
 * the second one needs that code. So no single call can start the printer, and the code is only good
 * for exactly the print that the user was asked about.
 */
export class Prints {
  private readonly plans = new Map<string, { request: PrintRequest; expiresAt: number }>();
  private lastStart: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly jobs: Jobs,
    private readonly printers: Printers,
    private readonly profiles: Profiles,
    private readonly spools: Spools,
    private readonly audit: Audit,
  ) {}

  async prepare(request: PrintRequest): Promise<PrintPlan> {
    requirePrintRight();
    const { job, printer, spool } = await this.check(request);
    const { result } = job;
    const confirmationCode = crypto.randomUUID().slice(0, 8);
    const now = Date.now();
    for (const [code, plan] of this.plans) if (plan.expiresAt < now) this.plans.delete(code);
    this.plans.set(confirmationCode, { request, expiresAt: now + CONFIRMATION_MS });

    const left = Math.round(spool.remainingGrams - result.filamentGrams);
    return {
      started: false,
      question: [
        `Print ${job.modelName} on ${printer.name} now?`,
        `Time: ${formatTime(result.printSeconds)}.`,
        `Filament: ${result.filamentGrams.toFixed(1)} g of "${spool.name}", about ${left} g left after it.`,
        `First layer: nozzle ${result.nozzleTemperature.firstLayer} °C, bed ${result.bedTemperature.firstLayer} °C on the ${printer.plate}.`,
        'Is the bed empty, and is this spool loaded?',
      ].join('\n'),
      confirmationCode,
    };
  }

  /** One start at a time, so that two calls cannot both find the printer ready. */
  async start(request: PrintRequest, confirmationCode: string): Promise<StartedPrint> {
    requirePrintRight();
    const result = this.lastStart.then(() => this.run(request, confirmationCode));
    this.lastStart = result.catch(() => undefined);
    return result;
  }

  private async run(request: PrintRequest, code: string): Promise<StartedPrint> {
    const plan = this.plans.get(code);
    if (!plan || plan.expiresAt < Date.now() || !Bun.deepEquals(plan.request, request)) {
      throw new RequestError(
        'This confirmation code is not valid for this print. Call without a code and ask the user again',
      );
    }
    const { job, printer, spool } = await this.check(request);
    // Used up before the attempt: if it fails halfway, a retry needs a new yes.
    this.plans.delete(code);

    const file = printerFileName(job.modelName, job.id);
    await printer.connection.print(await this.jobs.gcodeFile(job.id), file);
    this.audit.add('print-started', `${job.modelName} on ${printer.name}`);
    const used = await this.spools.subtract(spool.id, job.id, job.result.filamentGrams);
    return { started: true, printer: printer.name, file, spool: used };
  }

  private async check({ jobId, printer: printerName, spoolId }: PrintRequest) {
    const job = await this.jobs.get(jobId);
    if (job.status !== 'done') throw new RequestError(`This job cannot print, it is ${job.status}`);
    const printer = await this.printers.get(printerName);
    const spool = await this.spools.get(spoolId);
    const { request, result } = job;

    const [jobMachine, machine] = await Promise.all([
      this.profiles.systemProfile('machine', request.printer),
      this.profiles.systemProfile('machine', printer.profile),
    ]);
    if (jobMachine !== machine) {
      throw new RequestError(`The job is sliced for "${request.printer}", not for ${printer.name}`);
    }
    if (request.plate !== printer.plate) {
      throw new RequestError(
        `The job is sliced for the ${request.plate}, but ${printer.name} has the ${printer.plate}`,
      );
    }
    if (request.filament !== spool.filamentProfile) {
      throw new RequestError(
        `The job is sliced for "${request.filament}", but the spool needs "${spool.filamentProfile}"`,
      );
    }
    if (spool.remainingGrams < result.filamentGrams) {
      throw new RequestError(
        `The job needs ${result.filamentGrams.toFixed(1)} g, but the spool has ${spool.remainingGrams} g left`,
      );
    }
    const status = await printer.connection.status();
    if (!status.ready) {
      const error = status.errorCode ? ` with error ${status.errorCode}` : '';
      throw new RequestError(`${printer.name} is not ready, it is ${status.state}${error}`);
    }
    return { job, printer, spool };
  }
}

/** The printer's firmware is picky about names, and an upload must not replace another file. */
function printerFileName(modelName: string, jobId: string): string {
  const name = modelName.replace(/\.stl$/i, '').replace(/[^A-Za-z0-9._-]+/g, '_');
  return `${name.slice(0, 60)}-${jobId.slice(-8)}.gcode`;
}

function formatTime(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
