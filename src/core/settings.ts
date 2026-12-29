import type { Db } from '../db/database.ts';
import { settings } from '../db/schema.ts';
import { requireOwner } from './actor.ts';
import type { Audit } from './audit.ts';
import { RequestError } from './request-error.ts';

export type Monitoring = {
  /** Whether slicer looks at every print by itself. */
  on: boolean;
  /** API key of TypeSafe. It never leaves the server, except to them. */
  key: string;
  /** How much of a photo to cut off at the top before it is sent, in percent. */
  cutPercent: number;
  /** Up to and with this layer it looks more often, because the part has to stick first. */
  firstLayers: number;
  firstMinutes: number;
  /** Between two looks after that. */
  laterMinutes: number;
};
export type StoredSettings = { developer: boolean; monitoring: Monitoring };

/** What the owner sees. Not the key, only whether there is one. */
export type ShownSettings = {
  developer: boolean;
  monitoring: Omit<Monitoring, 'key'> & { hasKey: boolean };
};
export type SettingsChange = { developer?: boolean; monitoring?: Partial<Monitoring> };

const DEFAULTS: StoredSettings = {
  developer: false,
  monitoring: {
    on: false,
    key: '',
    cutPercent: 30,
    firstLayers: 3,
    firstMinutes: 1,
    laterMinutes: 5,
  },
};

/** What the owner chooses for the whole server. */
export class Settings {
  constructor(
    private readonly db: Db,
    private readonly audit: Audit,
  ) {}

  /** For the server itself. It has the key. */
  get(): StoredSettings {
    const rows = this.db.select().from(settings).all();
    const stored = Object.fromEntries(rows.map(({ name, value }) => [name, value]));
    return {
      developer: (stored.developer as boolean | undefined) ?? DEFAULTS.developer,
      monitoring: { ...DEFAULTS.monitoring, ...(stored.monitoring as Partial<Monitoring>) },
    };
  }

  show(): ShownSettings {
    requireOwner();
    const { developer, monitoring } = this.get();
    const { key, ...rest } = monitoring;
    return { developer, monitoring: { ...rest, hasKey: key !== '' } };
  }

  /** Changes the given details. An empty key removes it, and turns the monitoring off. */
  change({ developer, monitoring }: SettingsChange): ShownSettings {
    requireOwner();
    const before = this.get();
    if (developer !== undefined && developer !== before.developer) {
      this.save('developer', developer);
      this.audit.add('settings-changed', `Developer mode ${developer ? 'on' : 'off'}`);
    }
    if (monitoring) {
      const after = { ...before.monitoring, ...monitoring };
      if (!after.key) {
        if (monitoring.on) throw new RequestError('Enter an API key of TypeSafe first');
        after.on = false;
      }
      if (!Bun.deepEquals(after, before.monitoring)) {
        this.save('monitoring', after);
        const key = after.key === before.monitoring.key ? '' : ', another API key';
        this.audit.add('settings-changed', `Print monitoring ${after.on ? 'on' : 'off'}${key}`);
      }
    }
    return this.show();
  }

  private save<Name extends keyof StoredSettings>(name: Name, value: StoredSettings[Name]): void {
    this.db
      .insert(settings)
      .values({ name, value })
      .onConflictDoUpdate({ target: settings.name, set: { value } })
      .run();
  }
}
