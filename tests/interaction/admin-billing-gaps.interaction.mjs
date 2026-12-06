import { expect } from '@playwright/test';
import { sampleId } from './admin-fixture.mjs';
import { origin, sampleStudent } from './fixture.mjs';
import { openAdmin, test } from './admin-support.mjs';

test('reviews missing memberships and missing active coverage', async ({ page, roster, adminApi }, info) => {
  const baseline = await adminApi.request('billing-gaps');
  expect(baseline.ok).toBe(true);
  expect(await baseline.json()).toEqual({ available: true, students: [], memberships: [] });
  await page.route(`${origin}/admin-api/billing-gaps`, async (route) => {
    expect(route.request().method()).toBe('GET');
    await route.fulfill({ json: {
      available: true,
      students: [{ id: sampleId, name: sampleStudent, enrollments: [{ id: 'sample-enrollment', className: 'Thu 4pm Samurai Squad' }] }],
      memberships: [
        { id: 'sample-active', name: 'Sample uncovered plan', status: 'Active', studentNames: ['Sample Kid Bravo'] },
        { id: 'sample-ended', name: 'Sample ended plan', status: 'Ended', studentNames: [] },
      ],
    } });
  });
  const admin = await openAdmin(page, roster.capture, info.project.name);
  await admin.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Admin menu', exact: true }).tap();
  await admin.getByRole('main').getByRole('button', { name: /^Billing gaps report/ }).tap();
  const students = admin.getByRole('region', { name: 'Students with unlinked active enrollments' });
  const memberships = admin.getByRole('region', { name: 'Memberships without an active enrollment' });
  await expect(students).toContainText('Thu 4pm Samurai Squad');
  await expect(memberships).toContainText('Sample uncovered plan');
  await expect(memberships.getByText('Sample ended plan')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('billing-gaps.png'), scale: 'css', caret: 'hide' });
  await memberships.getByText('Include inactive memberships', { exact: true }).tap();
  await expect(memberships).toContainText('Sample ended plan');
  await students.getByRole('button', { name: sampleStudent }).tap();
  await expect(admin.getByRole('heading', { name: sampleStudent, exact: true })).toBeVisible();
  expect(roster.markRequests).toHaveLength(0);
});
