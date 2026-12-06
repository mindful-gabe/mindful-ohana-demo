import { expect } from '@playwright/test';
import { test } from './support.mjs';

test('picker locked dates', async ({ page, roster }, info) => {
  const capture = () => page.screenshot({ path: info.outputPath('picker-locked-dates.png'), scale: 'css', caret: 'hide' });
  await page.locator('button.dateheader:visible').tap();
  const picker = page.getByRole('dialog', { name: 'Choose a date' });
  const past = picker.getByRole('button', { name: /past, coach PIN to edit/ }).first();
  const future = picker.getByRole('button', { name: /planned/ }).first();
  await expect(past).toHaveCSS('background-color', 'rgb(231, 234, 238)');
  await expect(future).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(past.locator('svg')).toHaveCount(0);
  await capture();
  await past.tap();
  await expect(picker).toBeHidden();
  expect(roster.markRequests).toHaveLength(0);
});
