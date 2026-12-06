import { expect } from '@playwright/test';
import { test } from './support.mjs';

test('footer legend size', async ({ page, roster }, info) => {
  const capture = () => page.screenshot({ path: info.outputPath('footer-legend-size.png'), scale: 'css', caret: 'hide' });
  const legend = page.locator('.footer .legend');
  if (info.project.name !== 'ipad-landscape') {
    await expect(legend).toBeHidden();
  } else {
    await expect(legend).toBeVisible();
    await expect(legend).toHaveCSS('font-size', '14px');
    await expect(legend.locator('i').first()).toHaveCSS('width', '15px');
    await expect(legend.locator('i').first()).toHaveCSS('height', '15px');
  }
  const overlapping = await page.locator('.footer').evaluate((footer) => {
    const visible = Array.from(footer.children).map((child) => child.getBoundingClientRect())
      .filter((rect) => rect.width && rect.height);
    return visible.some((rect, i) => visible.slice(i + 1).some((other) =>
      Math.min(rect.right, other.right) - Math.max(rect.left, other.left) > 1 &&
      Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top) > 1));
  });
  expect(overlapping).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(info.project.use.viewport.width);
  await capture();
  expect(roster.markRequests).toHaveLength(0);
});
