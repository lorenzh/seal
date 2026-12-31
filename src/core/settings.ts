import type { Db } from '../db/database.ts';
import { settings } from '../db/schema.ts';
import { currentActor, ForbiddenError, requireOwner } from './actor.ts';
import { AGENT_TOOL_NAMES, AGENT_TOOLS, type AgentTool, isDeleting } from './agent-tools.ts';
import type { Audit } from './audit.ts';
import { RequestError } from './request-error.ts';

/** What the monitoring looks for. */
export const PROBLEM_KINDS = ['loose', 'tangle', 'strand', 'blob'] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];

export type Monitoring = {
  /** Whether Seal looks at every print by itself. */
  on: boolean;
  /** Whether it may pause a print when a second check confirms a problem. */
  pause: boolean;
  /** Which problems pause it. The owner only hears about the others. */
  pauseFor: ProblemKind[];
  /** API key of TypeSafe. It never leaves the server, except to them. */
  key: string;
  /** How many photos of each camera it sends for a check. */
  photos: number;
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

/** `afterDays` without use Seal deletes a job. 0 keeps all of them. */
export type CleanupSettings = { afterDays: number };

/** Which tools agents have. */
export type ToolChoice = Record<AgentTool, boolean>;

export type StoredSettings = {
  developer: boolean;
  monitoring: Monitoring;
  notifications: Notifications;
  cleanup: CleanupSettings;
  tools: ToolChoice;
};

/** What the owner sees. Not the key, only whether there is one. */
export type ShownSettings = {
  developer: boolean;
  monitoring: Omit<Monitoring, 'key'> & { hasKey: boolean };
  notifications: Notifications;
  cleanup: CleanupSettings;
  tools: { topic: string; tools: { name: string; about: string; on: boolean }[] }[];
};
export type SettingsChange = {
  developer?: boolean;
  monitoring?: Partial<Monitoring>;
  notifications?: Partial<Notifications>;
  cleanup?: CleanupSettings;
  tools?: Partial<ToolChoice>;
};

const DEFAULTS: StoredSettings = {
  developer: false,
  monitoring: {
    on: false,
    pause: false,
    // Not for a single strand: it is common, and can be cut off after the print.
    pauseFor: ['loose', 'tangle', 'blob'],
    key: '',
    photos: 2,
    firstLayers: 3,
    firstMinutes: 1,
    laterMinutes: 5,
  },
  notifications: { requests: true, finished: true, help: true, emergency: true, checks: true },
  cleanup: { afterDays: 30 },
  // This goes for a new tool too, also when the owner made a choice about others before.
  tools: Object.fromEntries(
    AGENT_TOOL_NAMES.map((name) => [name, !isDeleting(name)]),
  ) as ToolChoice,
};

/** Moving was a part of control_printer once. Whoever turned that off then does not get it back. */
function withTools(chosen: Partial<ToolChoice> = {}): ToolChoice {
  const move_position = chosen.control_printer ?? DEFAULTS.tools.move_position;
  return { ...DEFAULTS.tools, move_position, ...chosen };
}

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
      tools: withTools(stored.tools as Partial<ToolChoice> | undefined),
    };
  }

  /** Refuses an agent without this tool, also on the web API. The owner may always do what it does. */
  requireTool(tool: AgentTool): void {
    const actor = currentActor();
    if (actor === 'owner' || (actor && this.get().tools[tool])) return;
    throw new ForbiddenError(
      `Only the owner can do this. They can allow it for agents in the settings of Seal, under MCP: ${tool}`,
    );
  }

  show(): ShownSettings {
    requireOwner();
    const { tools, monitoring, ...others } = this.get();
    const { key, ...rest } = monitoring;
    return {
      ...others,
      monitoring: { ...rest, hasKey: key !== '' },
      tools: AGENT_TOOLS.map((group) => ({
        topic: group.topic,
        tools: Object.entries(group.tools).map(([name, about]) => ({
          ...{ name, about, on: tools[name as AgentTool] },
        })),
      })),
    };
  }

  /** Changes the given details. An empty key removes it, and turns the monitoring off. */
  change({ developer, monitoring, notifications, cleanup, tools }: SettingsChange): ShownSettings {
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
        const photos =
          after.photos === before.monitoring.photos
            ? ''
            : `, photos for each check: ${after.photos}`;
        const key = after.key === before.monitoring.key ? '' : ', another API key';
        this.audit.add('settings-changed', `Print monitoring ${state}${photos}${key}`);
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
    if (tools) {
      const after = { ...before.tools, ...tools };
      const changed = AGENT_TOOL_NAMES.filter((name) => after[name] !== before.tools[name]);
      if (changed.length > 0) this.save('tools', after);
      for (const on of [true, false]) {
        const names = changed.filter((name) => after[name] === on);
        if (!names.length) continue;
        const what = `Tools for agents ${on ? 'on' : 'off'}: ${names.join(', ')}`;
        this.audit.add('settings-changed', what);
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
