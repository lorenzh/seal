import type { Core } from '../core/core.ts';
import type { Login } from '../login.ts';
import { Push } from '../push/push.ts';
import { Agents } from './agents.ts';
import { authSecret } from './auth.ts';
import { Owner } from './owner.ts';

/** A phone that was off still shows in the morning how the print of the night went. */
const NEWS_SECONDS = 12 * 60 * 60;

async function isInUse({ printers, profiles }: Core): Promise<boolean> {
  try {
    return printers.hasAny() || (await profiles.hasOwn());
  } catch {
    // The profiles cannot be read. Someone put them there, so the server is not new.
    return true;
  }
}

/** Opens who may use the server. `wrongDelayMs` is how long a wrong password takes. */
export async function openLogin(
  core: Core,
  dataDir: string,
  wrongDelayMs?: number,
  sendPush?: Parameters<typeof Push.open>[2],
): Promise<Login> {
  const { db, audit, printRequests } = core;
  const owner = new Owner(db, audit, await authSecret(dataDir), () => isInUse(core), wrongDelayMs);
  const agents = new Agents(db, audit);
  const push = await Push.open(db, dataDir, sendPush);
  push.onLost = () => audit.add('device-lost', 'Open slicer on it to turn them on again');
  agents.onRemoved = (id) => printRequests.withdraw(id);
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
  core.printWatch.onNews = ({ printer, file, title, body }) => {
    push.send({ title, body, path: '/printer', id: `${printer}/${file}`, seconds: NEWS_SECONDS });
  };
  return { core, owner, agents, push };
}
