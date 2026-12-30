import { asc, eq } from 'drizzle-orm';
import { type Db, withoutNulls } from '../db/database.ts';
import { spoolPrints, spools } from '../db/schema.ts';
import type { Audit } from './audit.ts';
import type { Profiles } from './profiles.ts';
import { RequestError } from './request-error.ts';

export type SpoolDetails = {
  name: string;
  /** The filament profile that jobs for this spool must use. */
  filamentProfile: string;
  remainingGrams: number;
  color?: string;
  note?: string;
};

export type Spool = SpoolDetails & {
  id: string;
  prints: { jobId: string; grams: number; startedAt: string }[];
};

/** Filament spools and what is left on them. */
export class Spools {
  constructor(
    private readonly db: Db,
    private readonly profiles: Profiles,
    private readonly audit: Audit,
  ) {}

  async list(): Promise<Spool[]> {
    const prints = Map.groupBy(
      this.db.select().from(spoolPrints).orderBy(asc(spoolPrints.position)).all(),
      (print) => print.spoolId,
    );
    const rows = this.db.select().from(spools).orderBy(asc(spools.position)).all();
    return rows.map(({ position: _, ...spool }) => ({
      ...withoutNulls(spool),
      prints: (prints.get(spool.id) ?? []).map(({ jobId, grams, startedAt }) => ({
        ...{ jobId, grams, startedAt },
      })),
    }));
  }

  /** When each job was printed last. */
  lastPrints(): Map<string, string> {
    const { jobId, startedAt } = spoolPrints;
    const prints = this.db
      .select({ jobId, startedAt })
      .from(spoolPrints)
      .orderBy(asc(spoolPrints.startedAt))
      .all();
    return new Map(prints.map((print) => [print.jobId, print.startedAt]));
  }

  async get(id: string): Promise<Spool> {
    const spool = (await this.list()).find((entry) => entry.id === id);
    if (!spool) throw new RequestError(`There is no spool with the id "${id}"`);
    return spool;
  }

  async add(details: SpoolDetails): Promise<Spool> {
    await this.profiles.systemProfile('filament', details.filamentProfile);
    const id = crypto.randomUUID();
    this.db
      .insert(spools)
      .values({ id, ...details })
      .run();
    this.audit.add('spool-added', details.name);
    return this.get(id);
  }

  /** Changes the given details. The others stay as they are. */
  async change(id: string, details: Partial<SpoolDetails>): Promise<Spool> {
    if (details.filamentProfile) {
      await this.profiles.systemProfile('filament', details.filamentProfile);
    }
    await this.get(id);
    const given = Object.values(details).some((value) => value !== undefined);
    if (given) this.db.update(spools).set(details).where(eq(spools.id, id)).run();
    const spool = await this.get(id);
    if (given) this.audit.add('spool-changed', `${spool.name}, ${spool.remainingGrams} g left`);
    return spool;
  }

  async remove(id: string): Promise<Spool> {
    const spool = await this.get(id);
    this.db.delete(spools).where(eq(spools.id, id)).run();
    return spool;
  }

  /** Records a started print and subtracts what it uses. */
  async subtract(id: string, jobId: string, grams: number): Promise<Spool> {
    this.db.transaction((tx) => {
      const spool = tx.select().from(spools).where(eq(spools.id, id)).get();
      if (!spool) throw new RequestError(`There is no spool with the id "${id}"`);
      const remainingGrams = Math.max(0, Math.round((spool.remainingGrams - grams) * 100) / 100);
      tx.update(spools).set({ remainingGrams }).where(eq(spools.id, id)).run();
      const startedAt = new Date().toISOString();
      tx.insert(spoolPrints).values({ spoolId: id, jobId, grams, startedAt }).run();
    });
    return this.get(id);
  }
}
