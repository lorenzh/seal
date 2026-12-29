import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db } from '../db/database.ts';
import { requireOwner } from './actor.ts';

const FOLDERS = ['models', 'documents', 'jobs', 'profiles', 'calibrations', 'inspections'];

/** What a developer wants to know about the server. */
export class Diagnostics {
  private readonly startedAt = new Date().toISOString();

  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
    private readonly orcaVersion: string,
  ) {}

  async read() {
    requireOwner();
    const [{ version: sqlite = '' } = {}] = this.db.all<{ version: string }>(
      'select sqlite_version() as version',
    );
    const folders = await Promise.all(
      FOLDERS.map(async (name) => ({ name, bytes: await size(join(this.dataDir, name)) })),
    );
    return {
      startedAt: this.startedAt,
      versions: { orca: this.orcaVersion, bun: Bun.version, sqlite },
      memoryBytes: process.memoryUsage.rss(),
      storage: [{ name: 'slicer.db', bytes: await this.databaseBytes() }, ...folders],
    };
  }

  /** The newest changes are in a file next to it. */
  private async databaseBytes(): Promise<number> {
    const path = join(this.dataDir, 'slicer.db');
    return (await size(path)) + (await size(`${path}-wal`));
  }
}

/** Of a file, or of a folder with everything in it. */
async function size(path: string): Promise<number> {
  const about = await stat(path).catch(() => undefined);
  if (!about) return 0;
  if (!about.isDirectory()) return about.size;
  const names = await readdir(path);
  const sizes = await Promise.all(names.map((name) => size(join(path, name))));
  return sizes.reduce((sum, bytes) => sum + bytes, 0);
}
