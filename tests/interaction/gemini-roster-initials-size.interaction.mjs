import { expect } from '@playwright/test';
import { test } from './support.mjs';

test('roster initials size', async ({ page, roster }, info) => {
  const capture = () => page.screenshot({ path: info.outputPath('roster-initials-size.png'), scale: 'css', caret: 'hide' });
  const initials = page.locator('.grid .card .photo-initials').first();
  await expect(initials).toBeVisible();
  await expect(initials).toHaveCSS('font-size', info.project.name === 'iphone' ? '34px' : '52px');
  await expect(initials).toHaveCSS('font-weight', '850');
  await capture();
  expect(roster.markRequests).toHaveLength(0);
});
