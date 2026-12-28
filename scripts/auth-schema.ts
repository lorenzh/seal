import { drizzle } from 'drizzle-orm/bun-sqlite';
import { createAuth } from '../src/auth/auth.ts';
import type { Db } from '../src/db/database.ts';

// `bun run db:auth` reads the tables that Better Auth needs from this. It opens no real database.
export const auth = createAuth(
  drizzle(':memory:') as unknown as Db,
  'x'.repeat(32),
  'http://localhost',
);
