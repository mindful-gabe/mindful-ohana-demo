import { expect } from '@playwright/test';
import { test } from './support.mjs';

test('splash skip target', async ({ page, roster }, info) => {
  const capture = () => page.screenshot({ path: info.outputPath('splash-skip-target.png'), scale: 'css', caret: 'hide' });
  // The roster fixture has already played the intro in this tab.
  await page.evaluate(() => sessionStorage.removeItem('mima.introPlayed'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  const skip = page.getByRole('button', { name: 'Tap to skip' });
  await expect(skip).toBeVisible();
  const target = await skip.boundingBox();
  expect(target.width).toBeGreaterThanOrEqual(44);
  expect(target.height).toBeGreaterThanOrEqual(44);
  await expect(skip).toHaveCSS('font-size', '22px');
  await expect(skip).toHaveCSS('background-color', 'rgb(248, 231, 171)');
  await capture();
  await skip.tap();
  await expect(page.locator('.intro')).toBeHidden();
  expect(roster.markRequests).toHaveLength(0);
});
