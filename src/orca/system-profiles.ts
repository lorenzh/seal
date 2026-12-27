import type { ProfileKind } from './data-dir.ts';

export type SystemProfile = {
  kind: ProfileKind;
  name: string;
  formerNames: string[];
  /** Empty when the profile fits every printer. */
  compatiblePrinters: string[];
};

/** Written by `scripts/index-profiles.ts` when the image is built. */
export type SystemProfileIndex = {
  profiles: SystemProfile[];
  /** The settings Orca's own profiles use, by kind. Not every setting Orca knows. */
  settings: Record<ProfileKind, string[]>;
};

export class SystemProfiles {
  private readonly byName = new Map<string, SystemProfile>();
  private readonly settings: Record<ProfileKind, Set<string>>;

  constructor(private readonly index: SystemProfileIndex) {
    for (const profile of index.profiles) {
      for (const name of [...profile.formerNames, profile.name]) {
        this.byName.set(`${profile.kind}\n${name}`, profile);
      }
    }
    this.settings = {
      machine: new Set(index.settings.machine),
      process: new Set(index.settings.process),
      filament: new Set(index.settings.filament),
    };
  }

  static async load(file: string): Promise<SystemProfiles> {
    return new SystemProfiles(await Bun.file(file).json());
  }

  list(kind: ProfileKind): SystemProfile[] {
    return this.index.profiles.filter((profile) => profile.kind === kind);
  }

  find(kind: ProfileKind, name: string): SystemProfile | undefined {
    return this.byName.get(`${kind}\n${name}`);
  }

  uses(kind: ProfileKind, setting: string): boolean {
    return this.settings[kind].has(setting);
  }

  /** Whether a setting is known to belong only to another kind, where this kind ignores it. */
  belongsElsewhere(kind: ProfileKind, setting: string): boolean {
    return (
      !this.uses(kind, setting) && Object.values(this.settings).some((set) => set.has(setting))
    );
  }
}
