import { desc, eq, lt } from 'drizzle-orm';
import type { Db } from '../db/database.ts';
import { audit } from '../db/schema.ts';
import { currentActor } from './actor.ts';

export type AuditAction =
  | 'signed-in'
  | 'sign-in-failed'
  | 'password-chosen'
  | 'password-changed'
  | 'two-factor-on'
  | 'two-factor-off'
  | 'passkey-added'
  | 'passkey-removed'
  | 'agent-added'
  | 'agent-changed'
  | 'agent-removed'
  | 'device-lost'
  | 'print-asked'
  | 'print-refused'
  | 'print-started'
  | 'print-paused'
  | 'print-resumed'
  | 'print-stopped'
  | 'guard-on'
  | 'guard-off'
  | 'guard-paused'
  | 'guard-stopped'
  | 'settings-changed'
  | 'control-asked'
  | 'control-refused'
  | 'head-moved'
  | 'heater-on'
  | 'heater-off'
  | 'job-removed'
  | 'file-added'
  | 'file-changed'
  | 'file-renamed'
  | 'file-moved'
  | 'file-removed'
  | 'folder-added'
  | 'folder-changed'
  | 'folder-removed'
  | 'printer-added'
  | 'printer-changed'
  | 'printer-removed'
  | 'plate-changed'
  | 'camera-added'
  | 'camera-changed'
  | 'camera-removed'
  | 'photo-removed'
  | 'profile-saved'
  | 'profile-removed'
  | 'spool-added'
  | 'spool-changed'
  | 'spool-removed';

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const PAGE = 50;

/** Remembers for a year who did what. */
export class Audit {
  constructor(private readonly db: Db) {}

  /** Records something that was done, by whoever acts now. */
  add(action: AuditAction, subject: string): void {
    const actor = currentActor();
    const agent = actor === undefined || actor === 'owner' ? null : actor.name;
    const now = new Date();
    this.db
      .insert(audit)
      .values({ id: Bun.randomUUIDv7(), at: now.toISOString(), agent, action, subject })
      .run();
    const oldest = new Date(now.getTime() - YEAR_MS).toISOString();
    this.db.delete(audit).where(lt(audit.at, oldest)).run();
  }

  /** Counts failures in a row in one entry, so that guessing does not bury everything else. */
  addFailure(subject: string): void {
    const last = this.db.select().from(audit).orderBy(desc(audit.id)).limit(1).get();
    if (last?.action !== 'sign-in-failed' || last.subject !== subject) {
      this.add('sign-in-failed', subject);
      return;
    }
    this.db
      .update(audit)
      .set({ times: last.times + 1, at: new Date().toISOString() })
      .where(eq(audit.id, last.id))
      .run();
  }

  /** The newest entries first. Pass the last id of a page to get the next one. */
  list(before?: string) {
    const entries = this.db
      .select()
      .from(audit)
      .where(before === undefined ? undefined : lt(audit.id, before))
      .orderBy(desc(audit.id))
      .limit(PAGE)
      .all();
    return { entries, more: entries.length === PAGE };
  }
}
