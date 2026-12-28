import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import type { Agent } from '../core/actor.ts';
import type { Audit } from '../core/audit.ts';
import { RequestError } from '../core/request-error.ts';
import type { Db } from '../db/database.ts';
import { agents, oauthConsent, oauthRefreshToken } from '../db/schema.ts';

const LINK_MS = 60 * 60 * 1000;
const NOTED_MS = 5 * 60 * 1000;
const LONGEST_NAME = 60;

/**
 * The agents that may use the server. One either signed in through the browser of the owner, or has a
 * key. What it may do is looked up for every request, so a change works at once.
 */
export class Agents {
  /** Runs when an agent is removed or may no longer ask for prints. */
  onRightLost: (agentId: string) => void = () => {};
  private readonly linkSecret = randomBytes(32);

  constructor(
    private readonly db: Db,
    private readonly audit: Audit,
  ) {}

  list() {
    const rows = this.db.select().from(agents).orderBy(asc(agents.addedAt)).all();
    return rows.map(({ id, name, clientId, mayPrint, addedAt, lastUsedAt }) => ({
      ...{ id, name, mayPrint, addedAt, lastUsedAt },
      hasKey: clientId === null,
    }));
  }

  /** Returns the key. It cannot be read again later. */
  addKey(name: string, mayPrint = false): string {
    const wanted = checkName(name);
    if (this.isTaken(wanted)) throw new RequestError(`There is an agent named "${wanted}" already`);
    const key = `slicer_${randomBytes(32).toString('base64url')}`;
    this.insert({ name: wanted, keyHash: hashOf(key), mayPrint });
    return key;
  }

  /** Lets in an agent that the owner just agreed to in the browser. */
  connect(clientId: string, name: string, mayPrint: boolean): void {
    const known = this.db.select().from(agents).where(eq(agents.clientId, clientId)).get();
    if (known) {
      this.change(known.id, mayPrint);
      return;
    }
    // The agent chose the name. It must not look like one that is here already.
    const wanted = name.trim().slice(0, LONGEST_NAME - 4) || 'Agent';
    let free = wanted;
    for (let i = 2; this.isTaken(free); i++) free = `${wanted} ${i}`;
    this.insert({ name: free, clientId, mayPrint });
  }

  change(id: string, mayPrint: boolean): void {
    const agent = this.get(id);
    if (agent.mayPrint === mayPrint) return;
    this.db.update(agents).set({ mayPrint }).where(eq(agents.id, id)).run();
    if (!mayPrint) this.onRightLost(id);
    this.audit.add('agent-changed', `${agent.name} ${rightsText(mayPrint)}`);
  }

  remove(id: string): void {
    const agent = this.get(id);
    this.db.transaction((tx) => {
      tx.delete(agents).where(eq(agents.id, id)).run();
      if (!agent.clientId) return;
      tx.delete(oauthConsent).where(eq(oauthConsent.clientId, agent.clientId)).run();
      tx.delete(oauthRefreshToken).where(eq(oauthRefreshToken.clientId, agent.clientId)).run();
    });
    this.onRightLost(id);
    this.audit.add('agent-removed', agent.name);
  }

  byKey(key: string): Agent | undefined {
    return this.use(
      this.db
        .select()
        .from(agents)
        .where(eq(agents.keyHash, hashOf(key)))
        .get(),
    );
  }

  byClient(clientId: string): Agent | undefined {
    return this.use(this.db.select().from(agents).where(eq(agents.clientId, clientId)).get());
  }

  /** A key that allows one kind of request to one path for an hour, for agents that use `curl`. */
  linkKey(agentId: string, method: string, path: string): string {
    const until = (Date.now() + LINK_MS).toString(36);
    return `${until}.${agentId}.${this.sign(agentId, method, path, until)}`;
  }

  /** The agent that made the link. It can only do what the link is for. */
  byLink(key: string, method: string, path: string): Agent | undefined {
    const [until = '', agentId = '', signature = ''] = key.split('.');
    const valid =
      Number.parseInt(until, 36) > Date.now() &&
      sameText(signature, this.sign(agentId, method, path, until));
    if (!valid) return undefined;
    const agent = this.use(this.db.select().from(agents).where(eq(agents.id, agentId)).get());
    return agent && { ...agent, mayPrint: false };
  }

  private get(id: string) {
    const agent = this.db.select().from(agents).where(eq(agents.id, id)).get();
    if (!agent) throw new RequestError('There is no such agent');
    return agent;
  }

  private isTaken(name: string): boolean {
    return this.db.select().from(agents).where(eq(agents.name, name)).get() !== undefined;
  }

  private insert(agent: { name: string; mayPrint: boolean; clientId?: string; keyHash?: string }) {
    const id = crypto.randomUUID();
    this.db
      .insert(agents)
      .values({ id, addedAt: new Date().toISOString(), ...agent })
      .run();
    this.audit.add('agent-added', `${agent.name} ${rightsText(agent.mayPrint)}`);
  }

  private use(agent: typeof agents.$inferSelect | undefined): Agent | undefined {
    if (!agent) return undefined;
    const now = Date.now();
    if (!agent.lastUsedAt || now - Date.parse(agent.lastUsedAt) > NOTED_MS) {
      const lastUsedAt = new Date(now).toISOString();
      this.db.update(agents).set({ lastUsedAt }).where(eq(agents.id, agent.id)).run();
    }
    return { id: agent.id, name: agent.name, mayPrint: agent.mayPrint };
  }

  private sign(agentId: string, method: string, path: string, until: string): string {
    return createHmac('sha256', this.linkSecret)
      .update(`${method} ${path} ${until} ${agentId}`)
      .digest('base64url');
  }
}

function checkName(name: string): string {
  const wanted = name.trim();
  if (!wanted) throw new RequestError('Give the agent a name');
  if (wanted.length > LONGEST_NAME) throw new RequestError('This name is too long');
  return wanted;
}

function rightsText(mayPrint: boolean): string {
  return mayPrint ? 'may ask for prints' : 'may not ask for prints';
}

/** Enough for long random keys. The password gets a slow hash instead. */
function hashOf(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function sameText(a: string, b: string): boolean {
  return timingSafeEqual(Buffer.from(hashOf(a)), Buffer.from(hashOf(b)));
}
