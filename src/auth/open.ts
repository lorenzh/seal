import type { Core } from '../core/core.ts';
import type { Asked } from '../core/requests.ts';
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
  const { db, audit, printRequests, controlRequests } = core;
  const owner = new Owner(db, audit, await authSecret(dataDir), () => isInUse(core), wrongDelayMs);
  const agents = new Agents(db, audit);
  const push = await Push.open(db, dataDir, sendPush);
  push.onLost = () => audit.add('device-lost', 'Open slicer on it to turn them on again');
  agents.onRemoved = (id) => {
    printRequests.withdraw(id);
    controlRequests.withdraw(id);
  };
  const notify =
    (wants: string, page: string) =>
    ({ id, agent, title, expiresAt }: Asked) => {
      const seconds = Math.round((Date.parse(expiresAt) - Date.now()) / 1000);
      push.send({ title: `${agent} ${wants}`, body: title, path: `${page}/${id}`, id, seconds });
    };
  printRequests.onAsked = notify('wants to print', '/prints');
  controlRequests.onAsked = notify('wants to use your printer', '/controls');
  core.printWatch.onNews = ({ printer, file, title, body }) => {
    push.send({ title, body, path: '/printer', id: `${printer}/${file}`, seconds: NEWS_SECONDS });
  };
  core.guard.onNews = ({ printer, file, title, body }) => {
    push.send({ title, body, path: '/printer', id: `${printer}/${file}`, seconds: NEWS_SECONDS });
  };
  core.inspections.onNews = ({ printer, file, title, body }) => {
    const id = `checks/${printer}/${file}`;
    push.send({ title, body, path: '/printer/checks', id, seconds: NEWS_SECONDS });
  };
  return { core, owner, agents, push };
}
