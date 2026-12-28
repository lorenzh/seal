import type { Core } from '../core/core.ts';
import type { Login } from '../login.ts';
import { Agents } from './agents.ts';
import { authSecret } from './auth.ts';
import { Owner } from './owner.ts';

/** Opens who may use the server. `wrongDelayMs` is how long a wrong password takes. */
export async function openLogin(
  core: Core,
  dataDir: string,
  wrongDelayMs?: number,
): Promise<Login> {
  const { db, audit } = core;
  const owner = new Owner(db, audit, await authSecret(dataDir), wrongDelayMs);
  return { core, owner, agents: new Agents(db, audit) };
}
