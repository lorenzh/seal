import { writeJson } from './json-file.ts';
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
  private lastTask: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly profiles: Profiles,
  ) {}

  async list(): Promise<Spool[]> {
    const file = Bun.file(this.file);
    return (await file.exists()) ? file.json() : [];
  }

  async get(id: string): Promise<Spool> {
    const spool = (await this.list()).find((entry) => entry.id === id);
    if (!spool) throw new RequestError(`There is no spool with the id "${id}"`);
    return spool;
  }

  async add(details: SpoolDetails): Promise<Spool> {
    await this.profiles.systemProfile('filament', details.filamentProfile);
    return this.exclusively(async () => {
      const spool: Spool = { id: crypto.randomUUID(), ...details, prints: [] };
      await writeJson(this.file, [...(await this.list()), spool]);
      return spool;
    });
  }

  /** Changes the given details. The others stay as they are. */
  async change(id: string, details: Partial<SpoolDetails>): Promise<Spool> {
    if (details.filamentProfile) {
      await this.profiles.systemProfile('filament', details.filamentProfile);
    }
    return this.update(id, (spool) => ({ ...spool, ...details }));
  }

  /** Records a started print and subtracts what it uses. */
  subtract(id: string, jobId: string, grams: number): Promise<Spool> {
    return this.update(id, (spool) => ({
      ...spool,
      remainingGrams: Math.max(0, Math.round((spool.remainingGrams - grams) * 100) / 100),
      prints: [...spool.prints, { jobId, grams, startedAt: new Date().toISOString() }],
    }));
  }

  private update(id: string, change: (spool: Spool) => Spool): Promise<Spool> {
    return this.exclusively(async () => {
      const changed = change(await this.get(id));
      const spools = await this.list();
      await writeJson(
        this.file,
        spools.map((spool) => (spool.id === id ? changed : spool)),
      );
      return changed;
    });
  }

  private exclusively<T>(task: () => Promise<T>): Promise<T> {
    const result = this.lastTask.then(task);
    this.lastTask = result.catch(() => undefined);
    return result;
  }
}
