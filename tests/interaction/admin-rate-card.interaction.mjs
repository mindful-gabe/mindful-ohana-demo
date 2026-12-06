import { expect } from '@playwright/test';
import { openAdmin, test } from './admin-support.mjs';
import { origin } from './fixture.mjs';

test('reads monthly rates and the sibling discount', async ({ page, roster }, info) => {
  let available = false;
  await page.route(`${origin}/admin-api/rate-card`, async (route) => {
    expect(route.request().method()).toBe('GET');
    if (!available) return route.fulfill({ status: 404, json: {} });
    return route.fulfill({ json: { siblingDiscountPercent: 20, plans: [
      { id: 'sample-a', name: 'Sample Youth · 1 class', program: 'Youth', classesPerWeek: 1, monthlyRate: 140, legacyRate: 125, status: 'Confirmed' },
      { id: 'sample-b', name: 'Sample Adult · 2 classes', program: 'Adult', classesPerWeek: 2, monthlyRate: 180, legacyRate: null, status: 'Draft' },
    ] } });
  });
  const admin = await openAdmin(page, roster.capture, info.project.name);
  await admin.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Admin menu', exact: true }).tap();
  await admin.getByRole('main').getByRole('button', { name: /^Rate Card/ }).tap();
  await expect(admin.getByText('Rate Card is unavailable in this Airtable base.')).toBeVisible();
  available = true;
  await admin.getByRole('button', { name: 'Refresh', exact: true }).tap();
  const youth = admin.getByRole('article', { name: 'Sample Youth · 1 class' });
  await expect(youth).toContainText('$140.00');
  await expect(youth).toContainText('$125.00');
  await expect(youth).toContainText('Confirmed');
  await expect(admin.getByRole('article', { name: 'Sample Adult · 2 classes' })).toContainText('Draft');
  await expect(admin.getByText('20%', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('rate-card.png'), scale: 'css', caret: 'hide' });
  expect(roster.markRequests).toHaveLength(0);
});
