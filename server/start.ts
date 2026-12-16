import { loadEnvFile } from './env.js';

loadEnvFile();

// Imported after the .env file is loaded, because the config reads the environment once.
const { startServer } = await import('./boot.js');

try {
  await startServer();
} catch (error) {
  console.error('[wanas] failed to start:', error);
  process.exit(1);
}
