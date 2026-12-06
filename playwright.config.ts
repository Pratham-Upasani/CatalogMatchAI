import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const fixtureDir = process.env.CATALOG_E2E_FIXTURES ?? `.wrangler/e2e/${randomUUID()}`;
process.env.CATALOG_E2E_FIXTURES = fixtureDir;
const baseURL = process.env.CATALOG_E2E_URL || 'http://localhost:5174';
const chrome = process.platform === 'win32' && existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe');
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  use: { baseURL, channel: chrome ? 'chrome' : undefined, trace: 'retain-on-failure' },
  webServer: {
    command: 'node scripts/e2e-server.mjs',
    url: `${baseURL}/api/health`,
    env: { CATALOG_E2E_FIXTURES: fixtureDir, CATALOG_E2E_URL: baseURL },
    reuseExistingServer: false,
    timeout: 150_000,
  },
});
