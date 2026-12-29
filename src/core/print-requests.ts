import { currentActor, requireOwner } from './actor.ts';
import type { Audit } from './audit.ts';
import { type PrintRequest, type Prints, printTitle, type StartedPrint } from './prints.ts';
import { RequestError } from './request-error.ts';

const OPEN_MS = 30 * 60 * 1000;
/** Every one sends a notification, so an agent cannot ask without end. */
const MOST_WAITING = 5;

export type AskedPrint = PrintRequest & {
  id: string;
  /** The name of the agent that asks. */
  agent: string;
  /** What to print where, for a notification. */
  title: string;
  askedAt: string;
  expiresAt: string;
  state: 'waiting' | 'starting' | 'started' | 'refused' | 'expired' | 'failed';
  /** Why it failed. */
  problem?: string;
};

/**
 * Prints that agents ask for. Only the owner can start them, so no agent can claim a yes that nobody
 * gave. They live in memory: after a restart the agent has to ask again.
 */
export class PrintRequests {
  /** Tells the owner about a new one. */
  onAsked: (asked: AskedPrint) => void = () => {};
  private readonly requests = new Map<string, { agentId: string; asked: AskedPrint }>();
  private readonly answered = new Set<() => void>();

  constructor(
    private readonly prints: Prints,
    private readonly audit: Audit,
  ) {}

  /** Asks the owner. Asking for the same print again returns the request that waits already. */
  async ask({ jobId, printer, spoolId }: PrintRequest): Promise<AskedPrint> {
    const agent = currentActor();
    if (!agent || agent === 'owner') throw new Error('The owner prints without asking');
    const request = { jobId, printer, spoolId };
    const plan = await this.prints.check(request);

    this.expire();
    const waiting = [...this.requests.values()].filter(
      ({ agentId, asked }) => agentId === agent.id && asked.state === 'waiting',
    );
    const same = waiting.find(
      ({ asked }) =>
        asked.jobId === jobId && asked.printer === printer && asked.spoolId === spoolId,
    );
    if (same) return { ...same.asked };
    if (waiting.length >= MOST_WAITING) {
      throw new RequestError('Too many prints wait for the owner already');
    }

    const now = Date.now();
    const asked: AskedPrint = {
      id: crypto.randomUUID(),
      agent: agent.name,
      title: printTitle(plan),
      ...request,
      askedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + OPEN_MS).toISOString(),
      state: 'waiting',
    };
    this.requests.set(asked.id, { agentId: agent.id, asked });
    this.audit.add('print-asked', asked.title);
    this.onAsked({ ...asked });
    return { ...asked };
  }

  /** For the agent that asked. Waits up to `waitMs` for the answer of the owner. */
  async answerFor(id: string, waitMs = 0): Promise<AskedPrint> {
    const agent = currentActor();
    const until = Date.now() + waitMs;
    for (;;) {
      this.expire();
      const found = this.requests.get(id);
      if (!found || !agent || agent === 'owner' || found.agentId !== agent.id) {
        throw new RequestError('This print is not known. Ask again with start_print');
      }
      const left = until - Date.now();
      const open = found.asked.state === 'waiting' || found.asked.state === 'starting';
      if (!open || left <= 0) return { ...found.asked };
      await this.nextAnswer(left);
    }
  }

  /** The newest first. Answered ones stay for a while, so that a late look says what happened. */
  list(): AskedPrint[] {
    requireOwner();
    this.expire();
    return [...this.requests.values()].map(({ asked }) => ({ ...asked })).reverse();
  }

  /** Whether it still waits, before the owner has to prove who they are. */
  requireWaiting(id: string): AskedPrint {
    requireOwner();
    this.expire();
    const asked = this.requests.get(id)?.asked;
    if (!asked) throw new RequestError('This request is gone. The agent has to ask again');
    if (asked.state !== 'waiting') {
      throw new RequestError(`This request is ${asked.state} already`);
    }
    return asked;
  }

  /** Starts the print. When the printer is not ready, the request keeps waiting. */
  confirm(id: string): Promise<StartedPrint> {
    requireOwner();
    return this.prints.inTurn(async () => {
      const asked = this.requireWaiting(id);
      try {
        const { jobId, printer, spoolId } = asked;
        const started = await this.prints.print({ jobId, printer, spoolId }, asked.agent, () => {
          // Refused or expired while the printer was asked for its state.
          this.requireWaiting(id);
          asked.state = 'starting';
        });
        this.settle(asked, 'started');
        return started;
      } catch (error) {
        // `starting` means that something may have reached the printer. A retry needs a new yes.
        if ((asked.state as AskedPrint['state']) === 'starting') {
          asked.problem = error instanceof Error ? error.message : String(error);
          this.settle(asked, 'failed');
        }
        throw error;
      }
    });
  }

  refuse(id: string): void {
    const asked = this.requireWaiting(id);
    this.audit.add('print-refused', `${asked.title}, asked by ${asked.agent}`);
    this.settle(asked, 'refused');
  }

  /** Whether a print that is not answered yet, or starts right now, fits. */
  isOpen(fits: (asked: AskedPrint) => boolean): boolean {
    this.expire();
    return [...this.requests.values()].some(
      ({ asked }) => (asked.state === 'waiting' || asked.state === 'starting') && fits(asked),
    );
  }

  /** Forgets what an agent asked for when it loses access. */
  withdraw(agentId: string): void {
    for (const [id, { agentId: from, asked }] of this.requests) {
      if (from === agentId && asked.state === 'waiting') this.requests.delete(id);
    }
    this.wake();
  }

  private settle(asked: AskedPrint, state: AskedPrint['state']): void {
    asked.state = state;
    this.wake();
  }

  private wake(): void {
    for (const wake of this.answered) wake();
  }

  private async nextAnswer(ms: number): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(resolve, ms);
    this.answered.add(resolve);
    await promise;
    this.answered.delete(resolve);
    clearTimeout(timer);
  }

  private expire(): void {
    const now = Date.now();
    for (const [id, { asked }] of this.requests) {
      const end = Date.parse(asked.expiresAt);
      if (asked.state === 'waiting' && end <= now) asked.state = 'expired';
      if (asked.state !== 'starting' && end + OPEN_MS <= now) this.requests.delete(id);
    }
  }
}
