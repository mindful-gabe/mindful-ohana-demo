import { expect } from '@playwright/test';
import { test } from './support.mjs';

test('roster eye target', async ({ page, roster }, info) => {
  const capture = () => page.screenshot({ path: info.outputPath('roster-eye-target.png'), scale: 'css', caret: 'hide' });
  const eye = page.locator('.card__eye--photo').filter({ visible: true }).first();
  await expect(eye).toBeVisible();
  const target = await eye.boundingBox();
  expect(target.width).toBe(44);
  expect(target.height).toBe(44);
  await expect(eye).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.76)');
  await capture();
  await eye.tap({ position: { x: 6, y: 6 } });
  await expect(page.getByRole('dialog', { name: /Student details/ })).toBeVisible();
  expect(roster.markRequests).toHaveLength(0);
});
