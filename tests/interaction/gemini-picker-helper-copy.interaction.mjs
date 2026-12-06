import { expect } from '@playwright/test';
import { test } from './support.mjs';

test('picker helper copy', async ({ page, roster }, info) => {
  const capture = () => page.screenshot({ path: info.outputPath('picker-helper-copy.png'), scale: 'css', caret: 'hide' });
  await page.locator('button.dateheader:visible').tap();
  const picker = page.getByRole('dialog', { name: 'Choose a date' });
  const notes = picker.getByRole('listitem');
  await expect(notes).toHaveCount(2);
  await expect(notes.first()).toContainText('Past dates');
  await expect(notes.last()).toContainText('Future dates');
  await expect(notes.first()).toHaveCSS('font-size', '14px');
  const lineHeight = await notes.first().evaluate((line) => parseFloat(getComputedStyle(line).lineHeight));
  expect(lineHeight).toBeGreaterThan(21);
  await capture();
  expect(roster.markRequests).toHaveLength(0);
});
