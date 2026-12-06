import { expect } from '@playwright/test';
import { sampleId } from './admin-fixture.mjs';
import { origin, sampleStudent } from './fixture.mjs';
import { openAdmin, test } from './admin-support.mjs';

test('opens the read-only profile summary from Student Search', async ({ page, roster, adminApi }, info) => {
  await page.route(`${origin}/admin-api/students/${sampleId}`, async (route) => {
    expect(route.request().method()).toBe('GET');
    const response = await adminApi.request(`students/${sampleId}`);
    expect(response.ok).toBe(true);
    const profile = await response.json();
    expect(profile.summary.guardians).toEqual(['Sample Guardian']);
    profile.summary.rank = 'Sample orange belt';
    await route.fulfill({ json: profile });
  });
  const admin = await openAdmin(page, roster.capture, info.project.name);
  await admin.getByRole('button', { name: 'Student search', exact: true }).tap();
  const search = admin.getByRole('searchbox', { name: 'Search student names' });
  await search.fill('Alpha');
  await admin.getByRole('button', { name: /Sample Kid Alpha Student/ }).tap();
  await expect(admin.getByRole('heading', { name: sampleStudent, exact: true })).toBeVisible();
  const card = admin.getByRole('region', { name: 'Profile summary' });
  await expect(card).toContainText('Sample orange belt');
  await expect(card).toContainText('Thu 4pm Samurai Squad');
  await expect(card).toContainText('Sample Guardian');
  await expect(card).toContainText('Active');
  await expect(card).toContainText('Sample Family Plan');
  await page.screenshot({ path: info.outputPath('student-summary.png'), scale: 'css', caret: 'hide' });
  await admin.getByRole('button', { name: 'Back to list' }).tap();
  await expect(admin.getByRole('heading', { name: 'Class availability' })).toBeVisible();
  expect(roster.markRequests).toHaveLength(0);
});
