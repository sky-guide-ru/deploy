import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const api = path.resolve(process.env.API_DIR || path.join(root, '..', 'api'));
const web = path.resolve(process.env.WEB_DIST || path.join(root, '..', 'web', 'dist'));
const baseURL = process.env.E2E_URL || `http://localhost:${process.env.E2E_GEAR_PORT || 4002}`;
const artifacts = path.resolve(process.env.E2E_ARTIFACTS || path.join(root, 'e2e-results'));

export default defineConfig({
  testDir: '.', testMatch: 'gear.spec.mjs', workers: 1, timeout: 60_000,
  outputDir: path.join(artifacts, 'gear'),
  reporter: [['list'], ['html', { outputFolder: path.join(artifacts, 'report'), open: 'never' }]],
  use: { baseURL, browserName: 'chromium', viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true,
    screenshot: 'on', trace: 'retain-on-failure' },
  webServer: process.env.E2E_URL ? undefined : {
    command: `${JSON.stringify(process.execPath)} src/index.js`, cwd: api,
    url: `${baseURL}/healthz`, timeout: 120_000,
    env: { PORT: new URL(baseURL).port, WEB_DIST: web, HYPIXEL_API_KEY: '', PRICE_BACKFILL: '0' },
  },
});
