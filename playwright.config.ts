import { defineConfig } from '@playwright/test';
// Uses the Edge browser already on Windows, so nothing extra is downloaded.
export default defineConfig({
  testDir: 'e2e', timeout: 90_000, workers: 1, reporter: 'list', expect: { timeout: 8000 },
  use: { channel: 'msedge', baseURL: 'http://127.0.0.1:3197' },
  webServer: { command: 'npx tsx scripts/run.ts e2e', url: 'http://127.0.0.1:3197/api/health', timeout: 60_000, reuseExistingServer: false, gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } },
});
