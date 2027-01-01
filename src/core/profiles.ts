import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { readWithOrca, type SettingValue } from '../orca/cli.ts';
import {
  OrcaDataDir,
  PROFILE_KINDS,
  PROFILE_VERSION,
  type ProfileKind,
  SYSTEM_SUFFIX,
} from '../orca/data-dir.ts';
import { buildSpace, type MachineInfo, type SystemProfiles } from '../orca/system-profiles.ts';
import type { Audit } from './audit.ts';
import type { Commit, GitRepository } from './git.ts';
import { RequestError } from './request-error.ts';

const LIST_LIMIT = 100;

/** Entries of a profile file that are not settings. The server manages them. */
const RESERVED = new Set([
  ...['type', 'name', 'from', 'version', 'inherits', 'instantiation', 'setting_id', 'filament_id'],
  ...['compatible_printers', 'compatible_printers_condition'],
  ...['compatible_prints', 'compatible_prints_condition'],
]);

type ProfileFile = {
  inherits?: string;
  compatible_printers?: string[];
  compatible_printers_condition?: string;
  [setting: string]: SettingValue | undefined;
};

export type ProfileSummary = {
  name: string;
  source: 'user' | 'system';
  inherits?: string;
  /** Why it cannot be used. */
  problem?: string;
};

export type Profile = ProfileSummary & {
  kind: ProfileKind;
  /** Null for a system profile, which cannot be changed. */
  revision: string | null;
  /** What this profile sets itself. The rest comes from the profile it inherits. */
  ownSettings: Record<string, SettingValue>;
  settings: Record<string, SettingValue>;
};

export type SaveProfile = {
  kind: ProfileKind;
  name: string;
  /** Needed for a new profile. */
  inherits?: string;
  /** Settings to change. Null goes back to the inherited value. */
  settings: Record<string, SettingValue | null>;
  /** The revision that was read before, or null for a new profile. */
  revision: string | null;
  reason: string;
};

/** What a job needs to know about its profiles, as they were when it was made. */
export type SliceBase = {
  profileCommit: string;
  /** Whose profiles Orca has to read. */
  vendors: string[];
  /** Who made the printer. */
  vendor: string;
};

export type ProfileChoice = { printer: string; process: string; filament: string };
const CHOICE_KINDS = [
  ['printer', 'machine'],
  ['process', 'process'],
  ['filament', 'filament'],
] as const;

/** User profiles in the data volume, on top of the system profiles that ship with Orca. */
export class Profiles {
  private lastTask: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly orcaHome: string,
    private readonly repository: GitRepository,
    private readonly system: SystemProfiles,
    private readonly audit: Audit,
  ) {}

  async list(
    kind: ProfileKind,
    filter: { printer?: string | string[]; search?: string } = {},
  ): Promise<{ total: number; profiles: ProfileSummary[] }> {
    // With several printers, what fits one of them is enough.
    const printers = [filter.printer ?? []].flat();
    const lineages = await Promise.all(printers.map((name) => this.lineage('machine', name)));
    const printerNames = printers.length ? lineages.flat() : undefined;
    const search = filter.search?.toLowerCase() ?? '';
    const matches: (ProfileSummary & { specific: boolean })[] = [];

    for (const name of await this.userProfileNames(kind)) {
      if (!name.toLowerCase().includes(search)) continue;
      try {
        const madeFor = await this.compatiblePrinters(kind, name);
        if (printerNames && !fits(madeFor, printerNames)) continue;
        const { inherits } = await this.readFile(kind, name);
        matches.push({ name, source: 'user', inherits, specific: true });
      } catch (error) {
        if (!(error instanceof RequestError)) throw error;
        // Someone changed it by hand, or Orca dropped its parent. That must not hide the others.
        matches.push({ name, source: 'user', problem: error.message, specific: true });
      }
    }
    for (const { name, compatiblePrinters } of this.system.list(kind)) {
      if (!name.toLowerCase().includes(search)) continue;
      if (printerNames && !fits(compatiblePrinters, printerNames)) continue;
      matches.push({ name, source: 'system', specific: compatiblePrinters.length > 0 });
    }

    // The limit should drop the generic profiles before those made for the printer.
    matches.sort((a, b) => Number(b.specific) - Number(a.specific));
    return {
      total: matches.length,
      profiles: matches.slice(0, LIST_LIMIT).map(({ specific: _, ...summary }) => summary),
    };
  }

  /** Waits for a running save, so that the settings and the revision belong together. */
  get(kind: ProfileKind, name: string): Promise<Profile> {
    return this.exclusively(() => this.read(kind, name));
  }

  /** Every change to a user profile. A system profile has none. */
  async history(kind: ProfileKind, name: string): Promise<Commit[]> {
    return (await this.isUserProfile(kind, name))
      ? this.repository.history(relativePath(kind, name))
      : [];
  }

  save(change: SaveProfile): Promise<Profile> {
    return this.exclusively(() => this.write(change));
  }

  /** Deletes a user profile that no other one inherits. The commit before still has it. */
  remove(kind: ProfileKind, name: string): Promise<void> {
    return this.exclusively(async () => {
      if (!(await this.isUserProfile(kind, name))) {
        throw new RequestError(`There is no ${kind} profile "${name}" of your own`);
      }
      for (const other of await this.userProfileNames(kind)) {
        // One that cannot be read inherits nothing, and is the first that someone wants to delete.
        if ((await this.readFile(kind, other).catch(() => undefined))?.inherits === name) {
          throw new RequestError(`"${other}" inherits this profile`);
        }
      }
      const path = relativePath(kind, name);
      const file = join(this.repository.path, path);
      const text = await Bun.file(file).text();
      await rm(file);
      try {
        await this.repository.commitFile(path, `Delete ${name}\n\nProfile: ${kind}/${name}`);
      } catch (error) {
        await Bun.write(file, text);
        throw error;
      }
    });
  }

  /** Checks that the profiles exist and fit together, and returns where they come from. */
  prepareSlice(choice: ProfileChoice): Promise<SliceBase> {
    return this.exclusively(async () => {
      const printerNames = await this.lineage('machine', choice.printer);
      for (const kind of ['process', 'filament'] as const) {
        if (!fits(await this.compatiblePrinters(kind, choice[kind]), printerNames)) {
          throw new RequestError(
            `The ${kind} profile "${choice[kind]}" is not made for "${choice.printer}"`,
          );
        }
      }
      const vendors = await Promise.all(
        CHOICE_KINDS.map(([key, kind]) => this.vendor(kind, choice[key])),
      );
      const { vendor } = await this.machine(choice.printer);
      return { profileCommit: await this.repository.head(), vendors, vendor };
    });
  }

  /** Checks settings that one job changes in a process profile, like `save` checks them. */
  checkSettings(
    process: string,
    settings: Record<string, SettingValue>,
  ): Promise<Record<string, SettingValue>> {
    const name = `job ${crypto.randomUUID()}`;
    return this.exclusively(() =>
      this.readBack({ kind: 'process', name, settings }, process, undefined),
    );
  }

  /** The system profile that a profile is based on, or the profile itself. */
  async systemProfile(kind: ProfileKind, name: string): Promise<string> {
    return (await this.lineage(kind, name)).at(-1) ?? name;
  }

  /** Who made a printer and how large it is. A profile of the user can have a size of its own. */
  async machine(name: string): Promise<MachineInfo> {
    const names = await this.lineage('machine', name);
    const system = this.system.find('machine', names.at(-1) ?? '');
    let { area, height }: { area?: unknown; height?: unknown } = {};
    for (const userName of names.slice(0, -1)) {
      const file = await this.readFile('machine', userName);
      area ??= file.printable_area;
      height ??= file.printable_height;
    }
    const { vendor = '', space } = system ?? {};
    if (area === undefined && height === undefined) return { vendor, space };
    const corners = space && [
      ...space.x.map((x) => `${x}x${space.y[0]}`),
      ...space.x.map((x) => `${x}x${space.y[1]}`),
    ];
    return { vendor, space: buildSpace(area ?? corners, height ?? space?.height) };
  }

  private async vendor(kind: ProfileKind, name: string): Promise<string> {
    return this.system.find(kind, await this.systemProfile(kind, name))?.vendor ?? '';
  }

  private async read(kind: ProfileKind, name: string): Promise<Profile> {
    const vendor = await this.vendor(kind, name);
    const isUser = await this.isUserProfile(kind, name);
    await using dataDir = await OrcaDataDir.create(this.orcaHome, this.repository.path, [vendor]);
    const resolved = await this.resolve(dataDir, kind, name);
    const file = isUser ? await this.readFile(kind, name) : {};
    const ownSettings = settingsOf(file);

    return {
      kind,
      name,
      source: isUser ? 'user' : 'system',
      inherits: file.inherits,
      revision: isUser ? await this.repository.lastChange(relativePath(kind, name)) : null,
      ownSettings,
      settings: Object.fromEntries(
        Object.entries(resolved).filter(
          ([setting]) => this.system.uses(kind, setting) || setting in ownSettings,
        ),
      ),
    };
  }

  private async write(change: SaveProfile): Promise<Profile> {
    const { kind, name, reason, revision } = change;
    checkNewName(name);
    if (reason.trim() === '') throw new RequestError('Give a reason for the change');
    if (this.system.find(kind, name)) {
      throw new RequestError(
        `"${name}" is a system profile and cannot be changed. Save a new profile that inherits it`,
      );
    }

    const exists = await this.isUserProfile(kind, name);
    const path = relativePath(kind, name);
    const currentRevision = exists ? await this.repository.lastChange(path) : null;
    if (revision !== currentRevision) {
      throw new RequestError(
        exists
          ? `"${name}" is at revision ${currentRevision} now. Read it again before you change it`
          : `There is no ${kind} profile "${name}" yet. Create it with a null revision`,
      );
    }

    const before = exists ? await this.readFile(kind, name) : undefined;
    const inherits = change.inherits ?? before?.inherits;
    if (!inherits) throw new RequestError('A new profile must inherit an existing one');
    if ((await this.lineage(kind, inherits)).includes(name)) {
      throw new RequestError(`"${name}" cannot inherit from itself`);
    }

    const changed = await this.readBack(change, inherits, before);
    const after: ProfileFile = {
      ...(before ?? { version: PROFILE_VERSION }),
      ...changed,
      type: kind,
      name,
      from: 'User',
      inherits,
    };
    for (const [setting, value] of Object.entries(change.settings)) {
      if (value === null) delete after[setting];
    }
    if (before && Bun.deepEquals(before, after)) {
      throw new RequestError(`"${name}" already has these values`);
    }

    const file = join(this.repository.path, path);
    const previousText = exists ? await Bun.file(file).text() : undefined;
    await Bun.write(file, `${JSON.stringify(after, null, 2)}\n`);
    try {
      await this.repository.commitFile(path, `${reason.trim()}\n\nProfile: ${kind}/${name}`);
    } catch (error) {
      if (previousText === undefined) await rm(file);
      else await Bun.write(file, previousText);
      throw error;
    }
    this.audit.add('profile-saved', `${name}: ${reason.trim()}`);
    return this.read(kind, name);
  }

  /**
   * Has Orca read the new settings and returns them in the form Orca gives them. Orca drops unknown
   * settings, and turns a value like "21O" into 21, without an error. So every value that does not
   * come back as it went in is refused.
   */
  private async readBack(
    { kind, name, settings }: Pick<SaveProfile, 'kind' | 'name' | 'settings'>,
    inherits: string,
    before: ProfileFile | undefined,
  ): Promise<Record<string, SettingValue>> {
    const candidate: ProfileFile = { version: PROFILE_VERSION, ...before };
    for (const [setting, value] of Object.entries(settings)) {
      if (RESERVED.has(setting)) throw new RequestError(`"${setting}" is not a setting`);
      if (this.system.belongsElsewhere(kind, setting)) {
        throw new RequestError(`"${setting}" is not a ${kind} setting`);
      }
      candidate[setting] = value ?? undefined;
    }

    const vendor = await this.vendor(kind, inherits);
    await using dataDir = await OrcaDataDir.create(this.orcaHome, this.repository.path, [vendor]);
    await dataDir.write(kind, name, { ...candidate, type: kind, name, from: 'User', inherits });
    const resolved = await this.resolve(dataDir, kind, name);

    const result: Record<string, SettingValue> = {};
    for (const [setting, value] of Object.entries(settings)) {
      if (value === null) continue;
      const understood = resolved[setting];
      if (understood === undefined) throw new RequestError(`Orca has no setting "${setting}"`);
      if (!sameValue(value, understood)) {
        throw new RequestError(
          `Orca reads ${setting} ${JSON.stringify(value)} as ${JSON.stringify(understood)}`,
        );
      }
      result[setting] = understood;
    }
    return result;
  }

  private async resolve(dataDir: OrcaDataDir, kind: ProfileKind, name: string) {
    const file = await dataDir.profileFile(kind, name);
    return readWithOrca(this.orcaHome, dataDir.path, kind, file);
  }

  /** The profile and everything it inherits, up to the system profile. */
  private async lineage(kind: ProfileKind, name: string): Promise<string[]> {
    const names: string[] = [];
    let current = name;
    while (await this.isUserProfile(kind, current)) {
      if (names.includes(current)) throw new RequestError(`"${current}" inherits from itself`);
      names.push(current);
      const { inherits } = await this.readFile(kind, current);
      if (!inherits) throw new RequestError(`"${current}" does not inherit from another profile`);
      current = inherits;
    }
    const system = this.system.find(kind, current);
    if (!system) {
      const user = names.at(-1);
      throw new RequestError(
        `There is no ${kind} profile "${current}"${user ? `, which "${user}" inherits` : ''}`,
      );
    }
    return [...names, system.name];
  }

  private async compatiblePrinters(kind: ProfileKind, name: string): Promise<string[]> {
    const names = await this.lineage(kind, name);
    for (const userName of names.slice(0, -1)) {
      const file = await this.readFile(kind, userName);
      if (file.compatible_printers_condition) {
        throw new RequestError(
          `"${userName}" has a compatible_printers_condition, which this server cannot check`,
        );
      }
      if (file.compatible_printers?.length) return file.compatible_printers;
    }
    return this.system.find(kind, names.at(-1) ?? '')?.compatiblePrinters ?? [];
  }

  /** Whether someone made a profile here already. */
  async hasOwn(): Promise<boolean> {
    const names = await Promise.all(PROFILE_KINDS.map((kind) => this.userProfileNames(kind)));
    return names.some(({ length }) => length > 0);
  }

  private async userProfileNames(kind: ProfileKind): Promise<string[]> {
    try {
      const files = await readdir(join(this.repository.path, kind));
      return files
        .filter((file) => file.endsWith('.json'))
        .map((file) => file.slice(0, -'.json'.length))
        .sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  private async isUserProfile(kind: ProfileKind, name: string): Promise<boolean> {
    checkName(name);
    return Bun.file(join(this.repository.path, relativePath(kind, name))).exists();
  }

  private async readFile(kind: ProfileKind, name: string): Promise<ProfileFile> {
    const text = await Bun.file(join(this.repository.path, relativePath(kind, name))).text();
    const file = parseObject(text);
    if (file) return file;
    throw new RequestError(`The file of the ${kind} profile "${name}" is broken`);
  }

  private exclusively<T>(task: () => Promise<T>): Promise<T> {
    const result = this.lastTask.then(task);
    this.lastTask = result.catch(() => undefined);
    return result;
  }
}

/** Names become file names, and Orca splits its file lists at semicolons. */
function checkName(name: string): void {
  if (name === '' || name.startsWith('.') || /[/\\;]|\p{Cc}/u.test(name)) {
    throw new RequestError(`"${name}" is not a valid profile name`);
  }
}

function checkNewName(name: string): void {
  checkName(name);
  if (name.endsWith(SYSTEM_SUFFIX) || name.trim() !== name || Buffer.byteLength(name) > 200) {
    throw new RequestError(`"${name}" is not a valid name for a new profile`);
  }
}

function parseObject(text: string): ProfileFile | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value && !Array.isArray(value)
      ? (value as ProfileFile)
      : undefined;
  } catch {
    return undefined;
  }
}

function relativePath(kind: ProfileKind, name: string): string {
  return join(kind, `${name}.json`);
}

function settingsOf(file: ProfileFile): Record<string, SettingValue> {
  const settings: Record<string, SettingValue> = {};
  for (const [setting, value] of Object.entries(file)) {
    if (!RESERVED.has(setting) && value !== undefined) settings[setting] = value;
  }
  return settings;
}

function fits(compatiblePrinters: string[], printerNames: string[]): boolean {
  return (
    compatiblePrinters.length === 0 ||
    compatiblePrinters.some((printer) => printerNames.includes(printer))
  );
}

/** Orca may write a number differently, like 0.95 for 0.950. A single value may be a list. */
function sameValue(given: SettingValue, understood: SettingValue): boolean {
  const a = [given].flat();
  const b = [understood].flat();
  return a.length === b.length && a.every((value, i) => sameEntry(value, b[i] ?? ''));
}

function sameEntry(given: string, understood: string): boolean {
  if (given === understood) return true;
  return given.trim() !== '' && understood.trim() !== '' && Number(given) === Number(understood);
}
