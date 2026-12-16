import { createServer } from 'node:http';
import app from './index.js';
import { autoMigrate, port } from './config.js';
import { pool } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Migrations run at boot, so a brand-new empty database is ready before the first request
 * arrives. A database that is still waking up gets two more tries; after that the process
 * exits, which is what a host should see rather than a server that answers nothing.
 */
async function prepareDatabase(): Promise<void> {
  if (!autoMigrate) {
    console.log('[wanas] AUTO_MIGRATE is off: skipping migrations');
    return;
  }
  for (let attempt = 1; ; attempt += 1) {
    try {
      await runMigrations();
      console.log('[wanas] database schema is up to date');
      return;
    } catch (error) {
      if (attempt >= 3) throw error;
      console.error('[wanas] database not ready, retrying:', (error as Error).message);
      await wait(2000);
    }
  }
}

export async function startServer(): Promise<void> {
  await prepareDatabase();

  const server = createServer(app);
  // Behind a host's proxy a connection can idle; these stay a little above the usual 60s.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => { server.off('error', reject); resolve(); });
  });
  console.log(`[wanas] listening on port ${port}`);

  const shutdown = (signal: string) => {
    console.log(`[wanas] ${signal}: closing`);
    server.close(() => { void pool.end().finally(() => process.exit(0)); });
    // A hung connection must not hold the process open forever during a deploy.
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
