import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { CalibrationTest, Scale } from '../core/calibration-tests.ts';
import type { JobRequest } from '../core/jobs.ts';
import type { SliceResult, SliceSetup } from '../core/slice.ts';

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
