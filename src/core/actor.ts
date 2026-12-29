import { AsyncLocalStorage } from 'node:async_hooks';

/** An agent that the owner gave access. */
export type Agent = { id: string; name: string };
export type Actor = 'owner' | Agent;

const actors = new AsyncLocalStorage<Actor>();

/** Does something in the name of the owner or an agent. */
export function actAs<T>(actor: Actor, task: () => T): T {
  return actors.run(actor, task);
}

/** Who asked for what happens now, or undefined when nobody did. */
export function currentActor(): Actor | undefined {
  return actors.getStore();
}

/** The caller is known but may not do this. */
export class ForbiddenError extends Error {
  override name = 'ForbiddenError';
}

/** Refuses everyone but the owner in the web interface. */
export function requireOwner(): void {
  if (currentActor() === 'owner') return;
  throw new ForbiddenError(
    'Only the owner can do this, in the web interface. Agents ask with start_print or control_printer',
  );
}
