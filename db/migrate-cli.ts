import { loadEnvFile } from '../server/env.js';

loadEnvFile();

const { runMigrations, migrationsFolder } = await import('./migrate.js');
const { pool } = await import('./index.js');

try {
  console.log(`[wanas] applying migrations from ${migrationsFolder}`);
  await runMigrations();
  console.log('[wanas] database schema is up to date');
} catch (error) {
  console.error('[wanas] migration failed:', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
