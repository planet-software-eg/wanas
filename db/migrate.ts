import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { db } from './index.js';

/**
 * `migrations/` sits at the project root, two levels above both `db/` and `dist-server/db/`,
 * so the same folder is found whether the code runs from source or from the build.
 */
export const migrationsFolder = fileURLToPath(new URL('../../migrations', import.meta.url));

/**
 * Applies every migration the database has not seen yet, in order, and records each one in
 * drizzle's own `drizzle.__drizzle_migrations` table. On an empty database that means creating
 * the whole schema; on an up-to-date one it is a single read.
 */
export async function runMigrations(folder = migrationsFolder): Promise<void> {
  await migrate(db, { migrationsFolder: folder });
}
