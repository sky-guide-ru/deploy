import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const api = path.resolve(process.env.API_DIR || path.join(root, '..', 'api'));
const web = path.resolve(process.env.WEB_DIST || path.join(root, '..', 'web/dist'));
export default defineConfig({
  testDir: '.', testMatch: 'accounts.spec.mjs', workers: 1, timeout: 90_000,
  outputDir: path.join(root, 'e2e-results/accounts'),
  reporter: [['list'], ['html', { outputFolder: path.join(root, 'e2e-results/accounts-report'), open: 'never' }]],
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }, { name: 'webkit', use: { browserName: 'webkit' } }],
  use: { baseURL: 'http://127.0.0.1:4094', viewport: { width: 320, height: 640 }, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: [
    { command: `${JSON.stringify(process.execPath)} src/index.js`, cwd: api, url: 'http://127.0.0.1:4093/healthz', timeout: 120_000,
      env: { PORT: '4093', WEB_DIST: web, HYPIXEL_API_KEY: '', PRICE_BACKFILL: '0' } },
    { command: `${JSON.stringify(process.execPath)} e2e/account-server.mjs`, cwd: root, url: 'http://127.0.0.1:4094/healthz', timeout: 120_000,
      env: { API_DIR: api, WEB_DIST: web } },
  ],
});
