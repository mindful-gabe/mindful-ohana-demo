import { expect } from '@playwright/test';
import { test } from './support.mjs';

test('roster type pill size', async ({ page, roster }, info) => {
  const capture = () => page.screenshot({ path: info.outputPath('roster-type-pill-size.png'), scale: 'css', caret: 'hide' });
  for (const name of ['REGULAR', 'MAKE-UP']) {
    const pill = page.locator('.grid .card .badge--class-type').getByText(name, { exact: true }).first();
    await expect(pill).toBeVisible();
    await expect(pill).toHaveCSS('font-size', info.project.name === 'iphone' ? '10px' : '12px');
    await expect(pill).toHaveCSS('padding-left', info.project.name === 'iphone' ? '8px' : '10px');
  }
  await capture();
  expect(roster.markRequests).toHaveLength(0);
});
