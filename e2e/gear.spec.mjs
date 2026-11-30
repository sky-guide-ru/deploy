import { test, expect } from '@playwright/test';
import { prepareContext } from './browser.mjs';

test('Gear: equipment fits 320px when the player model falls back to an image', async ({ page, context }) => {
  await prepareContext(context);
  await context.addInitScript(() => localStorage.setItem('sb-lite', 'on'));
  // Exercise the real fallback with a deterministic square head, without external skin services.
  await page.route('**/api/player-skin/**', route => route.fulfill({ status: 404 }));
  const head = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.route('**/api/head/**', route => route.fulfill({ contentType: 'image/png', body: head }));
  await page.goto('/#/gear');
  const image = page.locator('.worn > img.worn-body');
  await expect(image).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('.worn-col')).toHaveCount(2);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - 320);
  const box = await image.boundingBox();
  // Only the reproduced legacy defect is expected; a different overflow still fails.
  // Remove this annotation once https://github.com/sky-guide-ru/web/issues/126 is fixed on main.
  test.fixme(overflow === 18 && box.width > 100, 'https://github.com/sky-guide-ru/web/issues/126');
  expect(overflow).toBeLessThanOrEqual(2);
  await expect(image).toHaveCSS('object-fit', 'contain');
  for (const column of await page.locator('.worn-col').all()) {
    const rect = await column.boundingBox();
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(320);
  }
});
