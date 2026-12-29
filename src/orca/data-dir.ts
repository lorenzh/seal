import { cp, exists, mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Orca's own names. A machine is a printer with a nozzle size. */
export const PROFILE_KINDS = ['machine', 'process', 'filament'] as const;

export type ProfileKind = (typeof PROFILE_KINDS)[number];

/** Marks the stand-in for a system profile, so that it does not share its name. */
export const SYSTEM_SUFFIX = ' (system)';

/** Orca skips a user profile without a version. The value itself does not matter. */
export const PROFILE_VERSION = '1.0.0.0';

/** Orca's name for the profiles that all vendors may use. */
export const SHARED_VENDOR = 'OrcaFilamentLibrary';

/**
 * A throwaway Orca data directory for one run.
 *
 * Orca resolves inherited values only for profiles it loaded from `<data dir>/user/default/<kind>`,
 * and only against vendors in `<data dir>/system`. A profile file from anywhere else is refused.
 */
export class OrcaDataDir implements AsyncDisposable {
  private constructor(readonly path: string) {}

  /** Orca reads only profiles of these vendors, which saves it time. Without them it reads all. */
  static async create(
    orcaHome: string,
    profilesDir: string,
    vendors?: string[],
  ): Promise<OrcaDataDir> {
    const dir = new OrcaDataDir(await mkdtemp(join(tmpdir(), 'orca-')));
    try {
      await mkdir(join(dir.path, 'system'));
      const bundled = join(orcaHome, 'resources/profiles');
      const wanted = vendors && new Set([...vendors, SHARED_VENDOR].map((name) => `${name}.opc`));
      for (const file of await readdir(bundled)) {
        if (wanted ? wanted.has(file) : file.endsWith('.opc')) {
          await symlink(join(bundled, file), join(dir.path, 'system', file));
        }
      }
      for (const kind of PROFILE_KINDS) {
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
   * everything from the system profile of that name, which Orca refuses if there is none. With
   * settings, it is a profile that differs from the named one in just these.
   */
  async profileFile(kind: ProfileKind, name: string, settings: object = {}): Promise<string> {
    const userFile = this.file(kind, name);
    if ((await exists(userFile)) && Object.keys(settings).length === 0) return userFile;

    // Orca skips a user profile that shares its name with a system profile.
    const childName = `${name}${SYSTEM_SUFFIX}`;
    return this.write(kind, childName, {
      ...settings,
      type: kind,
      name: childName,
      from: 'User',
      inherits: name,
      version: PROFILE_VERSION,
    });
  }

  /** Adds or replaces a user profile, for this run only. */
  async write(kind: ProfileKind, name: string, profile: object): Promise<string> {
    const file = this.file(kind, name);
    await Bun.write(file, JSON.stringify(profile));
    return file;
  }

  private file(kind: ProfileKind, name: string): string {
    return join(this.path, 'user/default', kind, `${name}.json`);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await rm(this.path, { recursive: true, force: true });
  }
}
