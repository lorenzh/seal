import { currentActor, requireOwner } from './actor.ts';
import type { Audit, AuditAction } from './audit.ts';
import { RequestError } from './request-error.ts';

/** Every one sends a notification, so an agent cannot ask without end. */
const MOST_WAITING = 5;

export type Asked = {
  id: string;
  /** The name of the agent that asks. */
  agent: string;
  /** What to do where, for a notification. */
  title: string;
  askedAt: string;
  expiresAt: string;
  state: 'waiting' | 'starting' | 'started' | 'refused' | 'expired' | 'failed';
  /** Why it failed. */
  problem?: string;
};

/**
 * Things that agents ask for and only the owner can do, so no agent can claim a yes that nobody gave.
 * They live in memory: after a restart the agent has to ask again.
 */
export abstract class Requests<What extends object> {
  /** Tells the owner about a new one. */
  onAsked: (asked: What & Asked) => void = () => {};
  private readonly requests = new Map<
    string,
    { agentId: string; what: What; asked: What & Asked }
  >();
  private readonly answered = new Set<() => void>();

  constructor(
    private readonly audit: Audit,
    private readonly openMs: number,
    private readonly names: { asked: AuditAction; refused: AuditAction; tool: string },
  ) {}

  /** Asks the owner. Asking for the same again returns the request that waits already. */
  protected add(what: What, title: string): What & Asked {
    const agent = currentActor();
    if (!agent || agent === 'owner') throw new Error('The owner does this without asking');
    this.expire();
    const waiting = [...this.requests.values()].filter(
      ({ agentId, asked }) => agentId === agent.id && asked.state === 'waiting',
    );
    const same = waiting.find((request) => Bun.deepEquals(request.what, what));
    if (same) return { ...same.asked };
    if (waiting.length >= MOST_WAITING) {
      throw new RequestError('Too many requests wait for the owner already');
    }

    const now = Date.now();
    const asked: What & Asked = {
      ...what,
      id: crypto.randomUUID(),
      agent: agent.name,
      title,
      askedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.openMs).toISOString(),
      state: 'waiting',
    };
    this.requests.set(asked.id, { agentId: agent.id, what, asked });
    this.audit.add(this.names.asked, title);
    this.onAsked({ ...asked });
    return { ...asked };
  }

  /** For the agent that asked. Waits up to `waitMs` for the answer of the owner. */
  async answerFor(id: string, waitMs = 0): Promise<What & Asked> {
    const agent = currentActor();
    const until = Date.now() + waitMs;
    for (;;) {
      this.expire();
      const found = this.requests.get(id);
      if (!found || !agent || agent === 'owner' || found.agentId !== agent.id) {
        throw new RequestError(`This request is not known. Ask again with ${this.names.tool}`);
      }
      const left = until - Date.now();
      const open = found.asked.state === 'waiting' || found.asked.state === 'starting';
      if (!open || left <= 0) return { ...found.asked };
      await this.nextAnswer(left);
    }
  }

  /** The newest first. Answered ones stay for a while, so that a late look says what happened. */
  list(): (What & Asked)[] {
    requireOwner();
    this.expire();
    return [...this.requests.values()].map(({ asked }) => ({ ...asked })).reverse();
  }

  /** Whether it still waits, before the owner has to prove who they are. */
  requireWaiting(id: string): What & Asked {
    requireOwner();
    this.expire();
    const asked = this.requests.get(id)?.asked;
    if (!asked) throw new RequestError('This request is gone. The agent has to ask again');
    if (asked.state !== 'waiting') {
      throw new RequestError(`This request is ${asked.state} already`);
    }
    return asked;
  }

  /**
   * Does what the owner said yes to. `task` calls `begin` right before anything reaches the printer.
   * When it fails earlier, the request keeps waiting. After that a retry needs a new yes.
   */
  protected async carryOut<Result>(
    id: string,
    task: (asked: What & Asked, begin: () => void) => Promise<Result>,
  ): Promise<Result> {
    const asked = this.requireWaiting(id);
    let begun = false;
    try {
      const result = await task(asked, () => {
        // Refused or expired while the printer was asked for its state.
        this.requireWaiting(id);
        asked.state = 'starting';
        begun = true;
      });
      this.settle(asked, 'started');
      return result;
    } catch (error) {
      if (begun) {
        asked.problem = error instanceof Error ? error.message : String(error);
        this.settle(asked, 'failed');
      }
      throw error;
    }
  }

  refuse(id: string): void {
    const asked = this.requireWaiting(id);
    this.audit.add(this.names.refused, `${asked.title}, asked by ${asked.agent}`);
    this.settle(asked, 'refused');
  }

  /** Whether one that is not answered yet, or is carried out right now, fits. */
  isOpen(fits: (asked: What & Asked) => boolean): boolean {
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

  private settle(asked: Asked, state: Asked['state']): void {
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
      if (asked.state !== 'starting' && end + this.openMs <= now) this.requests.delete(id);
    }
  }
}
