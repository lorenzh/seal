import { describe } from '../printer/printer.ts';
import { requireOwner } from './actor.ts';
import type { Audit } from './audit.ts';
import type { Guard } from './guard.ts';
import { describeSettings } from './job-settings.ts';
import type { Jobs } from './jobs.ts';
import type { Printers } from './printers.ts';
import type { Profiles } from './profiles.ts';
import { RequestError } from './request-error.ts';
import type { Spool, Spools } from './spools.ts';

const CONFIRMATION_MS = 30 * 60 * 1000;
const STARTS = Symbol('starts');

export type PrintRequest = { jobId: string; printer: string; spoolId: string };

export type PrintPlan = {
  started: false;
  /** What the user has to agree to. */
  question: string;
  confirmationCode: string;
};

export type StartedPrint = { started: true; printer: string; file: string; spool: Spool };

/**
 * Starts prints for the owner in two steps. The first call checks everything and returns a question
 * with a code, the second one needs that code. So no single call can start the printer, and the code
 * is only good for exactly the print that the owner was asked about. Agents use `PrintRequests`.
 */
export class Prints {
  private readonly plans = new Map<string, { request: PrintRequest; expiresAt: number }>();
  /** Runs as soon as a printer prints, which has its own temperatures from then on. */
  onStarted: (printer: string) => void = () => {};
  /** What comes last for each printer, and under `STARTS` the last start on any of them. */
  private readonly last = new Map<string | typeof STARTS, Promise<unknown>>();
  private closing = false;

  constructor(
    private readonly jobs: Jobs,
    private readonly printers: Printers,
    private readonly profiles: Profiles,
    private readonly spools: Spools,
    private readonly audit: Audit,
    private readonly guard: Guard,
  ) {}

  async prepare(request: PrintRequest): Promise<PrintPlan> {
    requireOwner();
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
        ...describeSettings(job.request),
        ...(result.pauses
          ? [`Pauses at ${result.pauses.join(' and ')} mm, until you resume it.`]
          : []),
        'Is the bed empty, and is this spool loaded?',
      ].join('\n'),
      confirmationCode,
    };
  }

  /** `guarded` turns on the emergency pause for this print. */
  start(request: PrintRequest, confirmationCode: string, guarded = false): Promise<StartedPrint> {
    requireOwner();
    return this.startInTurn(request.printer, () => {
      const plan = this.plans.get(confirmationCode);
      if (!plan || plan.expiresAt < Date.now() || !Bun.deepEquals(plan.request, request)) {
        throw new RequestError(
          'This confirmation code is not valid for this print. Call without a code first',
        );
      }
      // Used up before the attempt: if it fails halfway, a retry needs a new yes.
      return this.print(request, { guarded }, () => this.plans.delete(confirmationCode));
    });
  }

  /**
   * One thing at a time for each printer, so that two calls cannot both find it ready. It never waits for
   * another printer, because an upload takes minutes and a heater has to turn off in time.
   */
  async inTurn<Result>(printer: string, task: () => Promise<Result>): Promise<Result> {
    this.requireOpen();
    return this.after(printer, task);
  }

  /** Also one start at a time over all printers, so that two of them cannot count on the same filament. */
  async startInTurn<Result>(printer: string, start: () => Promise<Result>): Promise<Result> {
    this.requireOpen();
    return this.after(STARTS, () => this.after(printer, start));
  }

  /** Whether something is on its way to this printer, like an upload. */
  isBusy(printer: string): boolean {
    return this.last.has(printer);
  }

  private requireOpen(): void {
    if (this.closing) throw new RequestError('Seal is restarting. Try again in a minute');
  }

  private after<Result>(
    queue: string | typeof STARTS,
    task: () => Promise<Result>,
  ): Promise<Result> {
    const result = (this.last.get(queue) ?? Promise.resolve()).then(task);
    const done = () => {
      if (this.last.get(queue) === settled) this.last.delete(queue);
    };
    const settled = result.then(done, done);
    this.last.set(queue, settled);
    return result;
  }

  /**
   * For the end of the server: refuses anything new and waits for what is on its way. Cut off in the middle, the
   * printer could print while the spool stays full and the emergency pause off.
   */
  async close(): Promise<void> {
    this.closing = true;
    await Promise.all(this.last.values());
  }

  /**
   * Checks once more and starts the printer. Call it only `startInTurn`, and only after the yes of the
   * owner. `beforeStart` runs right before anything reaches the printer.
   */
  async print(
    request: PrintRequest,
    { askedBy, guarded }: { askedBy?: string; guarded: boolean },
    beforeStart: () => void,
  ): Promise<StartedPrint> {
    requireOwner();
    const plan = await this.check(request);
    const { job, printer, spool } = plan;
    beforeStart();

    const file = printerFileName(job.modelName, job.id);
    await printer.device.print(await this.jobs.gcodeFile(job.id), file, {
      texturedPlate: printer.plate === 'Textured PEI Plate',
    });
    this.onStarted(printer.name);
    this.audit.add('print-started', `${printTitle(plan)}${askedBy ? `, asked by ${askedBy}` : ''}`);
    // The same job has the same file, and an earlier yes does not count for this print.
    if (guarded) this.guard.begin(printer.name, file);
    else this.guard.turnOff(printer.name);
    const used = await this.spools.subtract(spool.id, job.id, job.result.filamentGrams);
    return { started: true, printer: printer.name, file, spool: used };
  }

  /** Finds everything that belongs to a print, and refuses what cannot print now. */
  async check({ jobId, printer: printerName, spoolId }: PrintRequest) {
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
    const status = await printer.device.status();
    if (!status.ready) {
      throw new RequestError(`${printer.name} is not ready, it is ${describe(status)}`);
    }
    return { job, printer, spool };
  }
}

export function printTitle(plan: {
  job: { modelName: string };
  printer: { name: string };
}): string {
  return `${plan.job.modelName} on ${plan.printer.name}`;
}

/** The printer's firmware is picky about names, and an upload must not replace another file. */
function printerFileName(modelName: string, jobId: string): string {
  const name = modelName.replace(/\.stl$/i, '').replace(/[^A-Za-z0-9._-]+/g, '_');
  return `${name.slice(0, 60)}${endOfFile(jobId)}`;
}

/** Whether a file on a printer was made from this job. */
export function isFileOf(file: string, jobId: string): boolean {
  return file.endsWith(endOfFile(jobId));
}

function endOfFile(jobId: string): string {
  return `-${jobId.slice(-8)}.gcode`;
}

function formatTime(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
