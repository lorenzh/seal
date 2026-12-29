import type { ProfileKind } from './data-dir.ts';

export type SystemProfile = {
  kind: ProfileKind;
  name: string;
  /** The folder it is in at Orca, like `BBL` for Bambu Lab. */
  vendor: string;
  formerNames: string[];
  /** Empty when the profile fits every printer. */
  compatiblePrinters: string[];
  /** Only for a machine, unless its profile describes it in a way we do not understand. */
  space?: BuildSpace;
};

export type MachineInfo = Pick<SystemProfile, 'vendor' | 'space'>;

/** Orca's name for Bambu Lab. */
export const BAMBU_VENDOR = 'BBL';

/** Where a printer can print, in millimeters. A round plate has its middle at 0. */
export type BuildSpace = {
  x: readonly [number, number];
  y: readonly [number, number];
  height: number;
};

/** Reads `printable_area`, a list of corners like `220x0`, and `printable_height`. */
export function buildSpace(area: unknown, height: unknown): BuildSpace | undefined {
  const corners = (Array.isArray(area) ? area : String(area ?? '').split(',')).map((corner) =>
    // Round plates come with numbers like `-1.2e-14`.
    /^([-+.\de]+)x([-+.\de]+)$/.exec(String(corner).trim()),
  );
  const top = Number(Array.isArray(height) ? height[0] : height);
  if (corners.length < 3 || corners.includes(null) || !(top > 0)) return undefined;
  const range = (axis: 1 | 2) => {
    const values = corners.map((corner) => Number(corner?.[axis]));
    return [Math.min(...values), Math.max(...values)] as const;
  };
  const space = { x: range(1), y: range(2), height: top };
  return [...space.x, ...space.y].every(Number.isFinite) ? space : undefined;
}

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
