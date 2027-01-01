import {
  type AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import type { AuditAction } from '../core/audit.ts';
import type { CalibrationTest, Scale } from '../core/calibration-tests.ts';
import type { CheckedCamera } from '../core/inspections.ts';
import type { JobRequest } from '../core/jobs.ts';
import type { StoredSettings } from '../core/settings.ts';
import type { SliceResult, SliceSetup } from '../core/slice.ts';
import type { Plate } from '../orca/plates.ts';
import type { Connection } from '../printer/connections.ts';
import { type Area, USUAL_AREA } from '../vision/area.ts';
import type { Question } from '../vision/typesafe.ts';

export * from './auth-schema.ts';

// After a change here run `bun run db:generate` and commit the migration it writes. Never edit a
// migration that has been deployed. Times are ISO strings, as in the API.

export const spools = sqliteTable('spools', {
  /** Keeps the order in which they were added. */
  position: integer().primaryKey({ autoIncrement: true }),
  id: text().notNull().unique(),
  name: text().notNull(),
  filamentProfile: text('filament_profile').notNull(),
  remainingGrams: real('remaining_grams').notNull(),
  color: text(),
  note: text(),
});

export const spoolPrints = sqliteTable(
  'spool_prints',
  {
    position: integer().primaryKey({ autoIncrement: true }),
    spoolId: text('spool_id')
      .notNull()
      .references(() => spools.id, { onDelete: 'cascade' }),
    jobId: text('job_id').notNull(),
    grams: real().notNull(),
    startedAt: text('started_at').notNull(),
  },
  (table) => [index('spool_prints_spool').on(table.spoolId)],
);

/** Projects, and the folders in them. */
export const folders = sqliteTable('folders', {
  id: text().primaryKey(),
  name: text().notNull(),
  /** Null for a project. */
  parentId: text('parent_id').references((): AnySQLiteColumn => folders.id, {
    onDelete: 'cascade',
  }),
});

/** Models and documents that the user keeps. The content is on the disk, under the same id. */
export const files = sqliteTable(
  'files',
  {
    id: text().primaryKey(),
    /** May differ from the name on the disk after the user renamed it. */
    name: text().notNull(),
    kind: text({ enum: ['model', 'document'] }).notNull(),
    folderId: text('folder_id').references(() => folders.id),
    bytes: integer().notNull(),
    addedAt: text('added_at').notNull(),
  },
  (table) => [index('files_folder').on(table.folderId)],
);

export const jobs = sqliteTable('jobs', {
  /** Starts with the time, so it also sorts by it. */
  id: text().primaryKey(),
  status: text({ enum: ['queued', 'running', 'done', 'failed'] }).notNull(),
  createdAt: text('created_at').notNull(),
  modelName: text('model_name').notNull(),
  request: text({ mode: 'json' }).$type<JobRequest>().notNull(),
  profileCommit: text('profile_commit').notNull(),
  setup: text({ mode: 'json' }).$type<SliceSetup>(),
  finishedAt: text('finished_at'),
  result: text({ mode: 'json' }).$type<Omit<SliceResult, 'gcodeFile'>>(),
  error: text(),
});

export const calibrations = sqliteTable(
  'calibrations',
  {
    /** Starts with the time, so it also sorts by it. */
    id: text().primaryKey(),
    createdAt: text('created_at').notNull(),
    filament: text().notNull(),
    test: text().$type<CalibrationTest>().notNull(),
    printer: text().notNull(),
    process: text().notNull(),
    jobId: text('job_id').notNull(),
    before: real().notNull(),
    scale: text({ mode: 'json' }).$type<Scale>().notNull(),
    howToRead: text('how_to_read').notNull(),
    photos: text({ mode: 'json' }).$type<string[]>().notNull(),
    suggestion: text({ mode: 'json' }).$type<{ value: number; reason: string; at: string }>(),
    result: text({ mode: 'json' }).$type<{ value: number; revision: string | null; at: string }>(),
  },
  (table) => [index('calibrations_filament').on(table.filament)],
);

/** The secret and the serial number, like the address, are only for the owner and the printer. */
export const printers = sqliteTable('printers', {
  /** Keeps the order in which they were added. */
  position: integer().primaryKey({ autoIncrement: true }),
  name: text().notNull().unique(),
  /** What it speaks. */
  connection: text().$type<Connection>().notNull().default('creality'),
  /** Address in the home network. Agents neither see nor change it. */
  host: text().notNull(),
  /** API key, password or access code. It never leaves the server, except to this printer. */
  secret: text(),
  serial: text(),
  /** The machine profile that describes this printer. */
  profile: text().notNull(),
  /** The build plate that is on the printer. */
  plate: text().$type<Plate>().notNull(),
  /** Ids from `cameras`, and `printer` for the one that is built in. The first one is shown first. */
  cameras: text({ mode: 'json' }).$type<string[]>().notNull().default(['printer']),
  /** Which part of the pictures of the built-in camera the monitoring sends. */
  area: text({ mode: 'json' }).$type<Area>().notNull().default(USUAL_AREA),
  /** Whether the live view shows only that part too. Agents always get all of it. */
  areaLive: integer('area_live', { mode: 'boolean' }).notNull().default(false),
});

/** Cameras next to the printers, like a webcam. */
export const cameras = sqliteTable('cameras', {
  /** Keeps the order in which they were added. */
  position: integer().primaryKey({ autoIncrement: true }),
  id: text().notNull().unique(),
  name: text().notNull().unique(),
  /** It may contain a password, so it never leaves the server. Empty after a restore. */
  url: text().notNull(),
  /** Which part of its pictures the monitoring sends. */
  area: text({ mode: 'json' }).$type<Area>().notNull().default(USUAL_AREA),
  /** Whether the live view shows only that part too. Agents always get all of it. */
  areaLive: integer('area_live', { mode: 'boolean' }).notNull().default(false),
});

/** Prints that were running at the last look, so that their end is noticed even after a restart. */
export const watchedPrints = sqliteTable('watched_prints', {
  printer: text().primaryKey(),
  file: text().notNull(),
  /** What the owner knows already. */
  state: text({ enum: ['printing', 'paused'] }).notNull(),
});

/** Prints that an agent may pause without asking, because the owner allowed it for this one. */
export const guardedPrints = sqliteTable('guarded_prints', {
  printer: text().primaryKey(),
  file: text().notNull(),
  /** False when only the print monitoring paused it, and the owner never let agents do that. */
  forAgents: integer('for_agents', { mode: 'boolean' }).notNull().default(true),
  /** Set once someone used it. */
  pausedAt: text('paused_at'),
  pausedBy: text('paused_by'),
  /** Where the print stood when it was first seen paused. At a later layer someone resumed it. */
  pausedLayer: integer('paused_layer'),
  reason: text(),
});

/** Heaters that Seal turned on, and when it has to turn them off, also after a restart. */
export const heatedPrinters = sqliteTable(
  'heated_printers',
  {
    printer: text().notNull(),
    heater: text({ enum: ['nozzle', 'bed'] }).notNull(),
    target: integer().notNull(),
    offAt: text('off_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.printer, table.heater] })],
);

/** Running prints that the monitoring looks at, so that a restart does not forget what the owner knows. */
export const followedPrints = sqliteTable('followed_prints', {
  printer: text().primaryKey(),
  file: text().notNull(),
  since: text().notNull(),
  /** The kinds of problems that the owner heard of. */
  told: text({ mode: 'json' }).$type<string[]>().notNull(),
});

/** What a model saw in the photos of a print. The photos are on the disk, under the same id. */
export const inspections = sqliteTable('inspections', {
  /** Starts with the time, so it also sorts by it. */
  id: text().primaryKey(),
  at: text().notNull(),
  printer: text().notNull(),
  file: text().notNull(),
  layer: integer().notNull(),
  photos: integer().notNull(),
  model: text(),
  answers: text({ mode: 'json' }).$type<Partial<Record<Question, number>>>(),
  tokens: integer(),
  milliseconds: integer(),
  /** The whole answer, for the developer mode. */
  raw: text({ mode: 'json' }).$type<unknown>(),
  /** Why there is no answer. */
  problem: text(),
  /** Whose photos these are, in this order. Empty for checks from before there could be several. */
  cameras: text({ mode: 'json' }).$type<CheckedCamera[]>(),
  /** Whether the owner got a notification. */
  reported: integer({ mode: 'boolean' }).notNull(),
  /**
   * What the owner sees on the photos: something to fix, something harmless like a fine string, nothing,
   * or they cannot tell. Null until they say it.
   */
  trouble: text({ enum: ['yes', 'harmless', 'no', 'unclear'] }),
});

/** What the owner chose for the whole server. The API key in it is only for its service. */
export const settings = sqliteTable('settings', {
  name: text().$type<keyof StoredSettings>().primaryKey(),
  value: text({ mode: 'json' }).$type<StoredSettings[keyof StoredSettings]>().notNull(),
});

/** Who may use the server besides the owner. */
export const agents = sqliteTable('agents', {
  id: text().primaryKey(),
  name: text().notNull(),
  /** Set for an agent that signed in through the browser. */
  clientId: text('client_id').unique(),
  /** Set for an agent with a key. The key itself is not stored. */
  keyHash: text('key_hash').unique(),
  addedAt: text('added_at').notNull(),
  lastUsedAt: text('last_used_at'),
});

/** Devices of the owner that get notifications. Their browser made these values. */
export const pushDevices = sqliteTable('push_devices', {
  endpoint: text().primaryKey(),
  p256dh: text().notNull(),
  auth: text().notNull(),
  /** The address of this server that the device uses. */
  origin: text().notNull(),
  addedAt: text('added_at').notNull(),
});

/** What happened, for the owner to look up. */
export const audit = sqliteTable('audit', {
  /** Starts with the time, so it also sorts by it. */
  id: text().primaryKey(),
  at: text().notNull(),
  /** The name at that time. Null is the owner, or a stranger who could not sign in. */
  agent: text(),
  action: text().$type<AuditAction>().notNull(),
  subject: text().notNull(),
  /** How often it happened, for sign-ins that failed again and again. */
  times: integer().notNull().default(1),
});
