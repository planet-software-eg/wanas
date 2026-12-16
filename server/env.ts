/**
 * Loads a local `.env` when there is one. Hosts inject the variables themselves, so a missing
 * file is not an error; an unreadable one is left alone for the host's own value to win.
 */
export function loadEnvFile(): void {
  try { process.loadEnvFile(); } catch { /* no .env here: the environment already has what it needs */ }
}
