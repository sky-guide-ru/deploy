import { test, expect } from '@playwright/test';
import { prepareContext } from './browser.mjs';
const UUID = '0123456789abcdef0123456789abcdef', PROFILE = 'fedcba9876543210fedcba9876543210';
test.beforeEach(async ({ request }) => { await request.post('/__test/reset'); });
async function prepare(context) {
  await context.setExtraHTTPHeaders({ 'X-E2E-Client': test.info().testId });
  await prepareContext(context);
  const response = await context.request.get('/api/news/latest'), latest = (await response.json()).latest;
  await context.addInitScript(latest => localStorage.setItem('sb-news-popup', latest || ''), latest);
  await context.route('**/v1/account/discord/start*', async route => {
    const response = await route.fetch({ maxRedirects: 0 });
    if (response.status() !== 303) return route.fulfill({ response });
    const state = new URL(response.headers().location).searchParams.get('state');
    const callback = `http://127.0.0.1:4094/v1/account/discord/callback?code=test-code&state=${state}`;
    // WebKit cannot fulfill an intercepted response with a 3xx status. Preserve the real state cookie and simulate the provider's return.
    await route.fulfill({ status: 200, headers: { 'content-type': 'text/html', 'set-cookie': response.headers()['set-cookie'] }, body: `<script>location.replace(${JSON.stringify(callback)})</script>` });
  });
}
const daily = page => page.locator('.daily.manual').filter({ hasText: 'Fetchur' }).locator('button.daily-check');
const fits = async page => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(2);

for (const lang of ['ru', 'en']) test(`${lang}: guest marks survive reload, stay profile-specific, then import through Discord and appear on another device`, async ({ page, context, browser }) => {
  await prepare(context);
  const prefix = lang === 'en' ? '/en/' : '/';
  await page.goto(`${prefix}?player=Steve#/overview`);
  await expect(daily(page)).toBeVisible();
  await expect(daily(page)).toHaveAttribute('aria-pressed', 'false');
  await daily(page).click();
  await expect(daily(page)).toHaveAttribute('aria-pressed', 'true');
  await page.reload(); await expect(daily(page)).toHaveAttribute('aria-pressed', 'true');
  await fits(page);
  const notice = page.locator('.account-notice').first();
  await expect(notice).toContainText(lang === 'en' ? 'Marks are stored in this browser' : 'Отметки хранятся в этом браузере');
  await page.goto(`${prefix}?player=Steve&profile=Other#/overview`);
  await expect(daily(page)).toHaveAttribute('aria-pressed', 'false');
  await page.locator('.daily.manual').filter({ hasText: 'Puzzler' }).locator('button.daily-check').click();
  await page.goto(`${prefix}?player=Steve#/guides/collectibles`);
  const found = page.locator('.collect-card').getByRole('button', { name: lang === 'en' ? 'Found' : 'Нашёл', exact: true }).first();
  await expect(found).toBeVisible(); await found.click();
  await page.reload();
  expect(await page.evaluate(profile => Object.values(JSON.parse(localStorage.getItem(`sb-fairy-marks@steve/${profile}`))).some(Boolean), PROFILE)).toBe(true);
  await expect(page.locator('.account-notice').first()).toBeVisible();
  await page.goto(`/v1/account/discord/start?lang=${lang}&next=${encodeURIComponent(`${prefix}#/overview`)}`);
  await expect(page.locator('#nick')).toBeVisible(); await fits(page);
  if (lang === 'en') expect(await page.locator('main').innerText()).not.toMatch(/[а-яё]/i);
  await page.locator('#nick').fill('Steve');
  await page.locator('button[type=submit]').click();
  await expect(daily(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.account-notice').first()).toContainText(lang === 'en' ? 'Saved across devices' : 'Сохранено на всех устройствах');
  const session = (await context.cookies()).find(c => c.name === 'sb_public');
  expect(session.httpOnly).toBe(true);
  const doc = await (await context.request.get('/v1/account/preferences')).json();
  expect(Object.keys(doc.entries).some(k => k.startsWith(`profile/${PROFILE}/sb-fairy-marks/`))).toBe(true);
  expect(Object.keys(doc.entries).some(k => k.startsWith(`profile/${'b'.repeat(32)}/sb-daily-marks/`))).toBe(true);
  await context.setOffline(true);
  await page.locator('.daily.manual').filter({ hasText: 'Puzzler' }).locator('button.daily-check').click();
  await expect(page.locator('.account-notice').first()).toContainText(lang === 'en' ? 'Offline.' : 'Нет связи.');
  await context.setOffline(false);
  await expect(page.locator('.account-notice').first()).toContainText(lang === 'en' ? 'Saved across devices' : 'Сохранено на всех устройствах');
  const other = await browser.newContext({ viewport: { width: 320, height: 640 } });
  try {
    await prepare(other); const next = await other.newPage();
    await next.goto(`/v1/account/discord/start?lang=${lang}&next=${encodeURIComponent(`${prefix}#/overview`)}`);
    await expect(daily(next)).toHaveAttribute('aria-pressed', 'true');
    await expect(next.locator('.account-notice').first()).toContainText(lang === 'en' ? 'Saved across devices' : 'Сохранено на всех устройствах');
    const saved = next.waitForResponse(r => r.url().endsWith('/v1/account/preferences') && r.request().method() === 'PUT' && r.status() === 200);
    await daily(next).click(); await saved;
    await page.reload(); await expect(daily(page)).toHaveAttribute('aria-pressed', 'false');
    await next.goto(`${prefix}?player=Steve&profile=Other#/overview`);
    await expect(next.locator('.daily.manual').filter({ hasText: 'Puzzler' }).locator('button.daily-check')).toHaveAttribute('aria-pressed', 'true');
    await fits(next);
  } finally { await other.close(); }
});

test('Discord mismatch keeps the user signed out and shows the in-game instruction; password owner still works', async ({ page, context }) => {
  await prepare(context);
  await page.goto('/v1/account/discord/start?lang=en');
  await page.locator('#nick').fill('Mismatch'); await page.locator('button[type=submit]').click();
  await expect(page.getByRole('alert')).toContainText('does not match');
  await expect(page.locator('main')).toContainText('My Profile → Social Media → Discord');
  expect((await context.request.get('/v1/account/preferences')).status()).toBe(401);
  await page.goto('/login?lang=en');
  await expect(page.getByRole('link', { name: 'Sign in with Discord', exact: true })).toBeVisible();
  await page.locator('#name').fill('Steve'); await page.locator('#password').fill('test-admin-password');
  await page.locator('button[type=submit]').click();
  expect((await context.request.get('/v1/account/discord/settings')).status()).toBe(200);
  await page.goto('/en/#/discordbot');
  await expect(page.locator('.discord-login-settings')).toBeVisible(); await fits(page);
});
