import type { Core } from '../core/core.ts';
import type { Login } from '../login.ts';
import { Push } from '../push/push.ts';
import { Agents } from './agents.ts';
import { authSecret } from './auth.ts';
import { Owner } from './owner.ts';

/** Opens who may use the server. `wrongDelayMs` is how long a wrong password takes. */
export async function openLogin(
  core: Core,
  dataDir: string,
  wrongDelayMs?: number,
  sendPush?: Parameters<typeof Push.open>[2],
): Promise<Login> {
  const { db, audit, printRequests } = core;
  const owner = new Owner(db, audit, await authSecret(dataDir), wrongDelayMs);
  const agents = new Agents(db, audit);
  const push = await Push.open(db, dataDir, sendPush);
  agents.onRightLost = (id) => printRequests.withdraw(id);
  printRequests.onAsked = ({ id, agent, title, expiresAt }) => {
    const seconds = Math.round((Date.parse(expiresAt) - Date.now()) / 1000);
    push.send({
      title: `${agent} wants to print`,
      body: title,
      path: `/prints/${id}`,
      id,
      seconds,
    });
  };
  return { core, owner, agents, push };
}
