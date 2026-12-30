import type { Db } from '../db/database.ts';
import { settings } from '../db/schema.ts';
import { requireOwner } from './actor.ts';
import type { Audit } from './audit.ts';
import { RequestError } from './request-error.ts';

/** What the monitoring looks for. */
export const PROBLEM_KINDS = ['loose', 'tangle', 'strand', 'blob'] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];

export type Monitoring = {
  /** Whether slicer looks at every print by itself. */
  on: boolean;
  /** Whether it may pause a print when a second check confirms a problem. */
  pause: boolean;
  /** Which problems pause it. The owner only hears about the others. */
  pauseFor: ProblemKind[];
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

/** What a notification can be about, with the words for the activity log. */
const NOTICES = {
  requests: 'when an agent asks',
  finished: 'when a print is finished',
  help: 'when a print needs help',
  emergency: 'about the emergency pause',
  checks: 'when a check finds something',
};
export type NoticeKind = keyof typeof NOTICES;
export const NOTICE_KINDS = Object.keys(NOTICES) as NoticeKind[];
/** Which ones the devices of the owner get. */
export type Notifications = Record<NoticeKind, boolean>;

/** `afterDays` without use slicer deletes a job. 0 keeps all of them. */
export type CleanupSettings = { afterDays: number };

export type StoredSettings = {
  developer: boolean;
  monitoring: Monitoring;
  notifications: Notifications;
  cleanup: CleanupSettings;
};

/** What the owner sees. Not the key, only whether there is one. */
export type ShownSettings = {
  developer: boolean;
  monitoring: Omit<Monitoring, 'key'> & { hasKey: boolean };
  notifications: Notifications;
  cleanup: CleanupSettings;
};
export type SettingsChange = {
  developer?: boolean;
  monitoring?: Partial<Monitoring>;
  notifications?: Partial<Notifications>;
  cleanup?: CleanupSettings;
};

const DEFAULTS: StoredSettings = {
  developer: false,
  monitoring: {
    on: false,
    pause: false,
    // Not for a single strand: it is common, and can be cut off after the print.
    pauseFor: ['loose', 'tangle', 'blob'],
    key: '',
    cutPercent: 30,
    firstLayers: 3,
    firstMinutes: 1,
    laterMinutes: 5,
  },
  notifications: { requests: true, finished: true, help: true, emergency: true, checks: true },
  cleanup: { afterDays: 30 },
};

function causes({ pauseFor }: Monitoring): string {
  return ` for ${pauseFor.join(', ') || 'nothing'}`;
}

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
      notifications: {
        ...DEFAULTS.notifications,
        ...(stored.notifications as Partial<Notifications>),
      },
      cleanup: { ...DEFAULTS.cleanup, ...(stored.cleanup as Partial<CleanupSettings>) },
    };
  }

  show(): ShownSettings {
    requireOwner();
    const { developer, monitoring, notifications, cleanup } = this.get();
    const { key, ...rest } = monitoring;
    return { developer, monitoring: { ...rest, hasKey: key !== '' }, notifications, cleanup };
  }

  /** Changes the given details. An empty key removes it, and turns the monitoring off. */
  change({ developer, monitoring, notifications, cleanup }: SettingsChange): ShownSettings {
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
        const state = after.on
          ? after.pause
            ? `on, may pause prints${causes(after)}`
            : 'on'
          : 'off';
        const key = after.key === before.monitoring.key ? '' : ', another API key';
        this.audit.add('settings-changed', `Print monitoring ${state}${key}`);
      }
    }
    if (notifications) {
      const after = { ...before.notifications, ...notifications };
      const changed = NOTICE_KINDS.filter((kind) => after[kind] !== before.notifications[kind]);
      if (changed.length > 0) this.save('notifications', after);
      for (const kind of changed) {
        const state = after[kind] ? 'on' : 'off';
        this.audit.add('settings-changed', `Notifications ${NOTICES[kind]} ${state}`);
      }
    }
    if (cleanup && cleanup.afterDays !== before.cleanup.afterDays) {
      this.save('cleanup', cleanup);
      const { afterDays } = cleanup;
      const what = afterDays ? `are deleted after ${afterDays} days without use` : 'stay';
      this.audit.add('settings-changed', `Old jobs ${what}`);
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
