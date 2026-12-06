import { expect } from '@playwright/test';
import { test } from './support.mjs';

test('roster stable tenure', async ({ page, roster }, info) => {
  const capture = () => page.screenshot({ path: info.outputPath('roster-stable-tenure.png'), scale: 'css', caret: 'hide' });
  let start = '2026-02-02';
  await page.route((url) => url.pathname === '/api/roster', async (route) => {
    const response = await route.fetch({ headers: { ...route.request().headers(), 'x-test-ip': '198.51.100.248' }, maxRedirects: 0 });
    if (!response.ok()) return route.fulfill({ response });
    const body = await response.json();
    const staff = body.rows.find(({ studentName }) => studentName === 'Sample Kid Grove');
    expect(staff).toBeDefined();
    Object.assign(staff, { studentName: 'Coach Milo Hartwell', role: 'coach', startedOn: start });
    await route.fulfill({ json: body });
  });
  const tenure = page.locator('.card').filter({ has: page.getByText('Milo Hartwell', { exact: true }) }).locator('.card__tenure');
  await page.reload();
  await expect(tenure).toHaveAttribute('aria-label', 'Member since 2026 (9 mos)');
  start = '2026-08-02';
  await page.reload();
  await expect(tenure).toHaveAttribute('aria-label', 'Member since 2026 (9 mos)');
  await expect(page.locator('.intro')).toBeHidden();
  await capture();
  expect(roster.markRequests).toHaveLength(0);
});
