import { cp, exists, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type ProfileKind = 'machine' | 'process' | 'filament';

const KINDS: ProfileKind[] = ['machine', 'process', 'filament'];

/** The bundled vendors we use. A printer from another vendor needs its vendor added here. */
const VENDORS = ['Creality', 'OrcaFilamentLibrary'];

/**
 * A throwaway Orca data directory for one run.
 *
 * Orca resolves inherited values only for profiles it loaded from `<data dir>/user/default/<kind>`,
 * and only against vendors in `<data dir>/system`. A profile file from anywhere else is refused.
 */
export class OrcaDataDir implements AsyncDisposable {
  private constructor(readonly path: string) {}

  static async create(orcaHome: string, profilesDir: string): Promise<OrcaDataDir> {
    const dir = new OrcaDataDir(await mkdtemp(join(tmpdir(), 'orca-')));
    try {
      await mkdir(join(dir.path, 'system'));
      for (const vendor of VENDORS) {
        const file = `${vendor}.opc`;
        await symlink(join(orcaHome, 'resources/profiles', file), join(dir.path, 'system', file));
      }
      for (const kind of KINDS) {
        const source = join(profilesDir, kind);
        const target = join(dir.path, 'user/default', kind);
        await mkdir(target, { recursive: true });
        if (await exists(source)) await cp(source, target, { recursive: true });
      }
      return dir;
    } catch (error) {
      await dir[Symbol.asyncDispose]();
      throw error;
    }
  }

  /**
   * Returns the file of a user profile. For any other name it adds a profile that inherits
   * everything from the system profile of that name, which Orca refuses if there is none.
   */
  async profileFile(kind: ProfileKind, name: string): Promise<string> {
    const dir = join(this.path, 'user/default', kind);
    const userFile = join(dir, `${name}.json`);
    if (await exists(userFile)) return userFile;

    // Orca skips a profile that shares its name with a system profile, or that has no version.
    const childName = `${name} (system)`;
    const childFile = join(dir, `${childName}.json`);
    await Bun.write(
      childFile,
      JSON.stringify({
        type: kind,
        name: childName,
        from: 'User',
        inherits: name,
        version: '1.0.0.0',
      }),
    );
    return childFile;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await rm(this.path, { recursive: true, force: true });
  }
}
