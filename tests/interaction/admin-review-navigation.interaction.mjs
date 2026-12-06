import { expect } from '@playwright/test';
import { openAdmin, test } from './admin-support.mjs';
import { origin, sampleStudent } from './fixture.mjs';
import { otherClassId } from './admin-fixture.mjs';

test.use({ reviewRosters: true });

test('returns to the tapped roster position and keeps the attendance list in the selected month', async ({ page, roster, adminApi }, { project }) => {
  await page.route(`${origin}/admin-api/classes?view=rosters`, async (route) => {
    const response = await adminApi.request('classes?view=rosters');
    const classes = await response.json();
    const tuesday = classes.find(({ id }) => id === otherClassId);
    const last = tuesday.enrollments.pop();
    tuesday.enrollments.push(...Array.from({ length: 14 }, (_, index) => ({
      ...last, id: `review-enrollment-${index}`, studentName: `Sample Long Roster ${index + 1}`,
    })), last);
    await route.fulfill({ json: classes });
  });
  const admin = await openAdmin(page, roster.capture, project.name);
  const nav = admin.getByRole('navigation', { name: 'Admin sections' });
  await roster.capture('Open a student near the end of a long class roster and return', async () => {
    const card = admin.getByRole('button', { name: /Tue 4pm Samurai Squad/ });
    if (await card.getAttribute('aria-expanded') === 'false') await card.tap();
    const student = admin.getByRole('button', { name: 'Sample Roster Tue 8', exact: true });
    await student.scrollIntoViewIfNeeded();
    const before = await admin.evaluate((node) => node.scrollTop);
    expect(before).toBeGreaterThan(0);
    await student.tap();
    await expect(admin.getByRole('heading', { name: 'Sample Roster Tue 8', exact: true })).toBeVisible();
    await admin.getByRole('button', { name: 'Back to list' }).tap();
    await expect(student).toBeInViewport();
    await expect.poll(() => admin.evaluate((node) => node.scrollTop)).toBeCloseTo(before, 0);
  });
  await roster.capture('Switch between a month with sessions and an empty month', async () => {
    await nav.getByRole('button', { name: 'Admin menu', exact: true }).tap();
    await admin.getByRole('main').getByRole('button', { name: /^Students Age/ }).tap();
    await admin.getByRole('button', { name: sampleStudent, exact: true }).tap();
    await admin.getByRole('tab', { name: 'Attendance history', exact: true }).tap();
    const months = admin.getByRole('combobox', { name: 'Month', exact: true });
    await expect(months).toHaveValue('10');
    await expect(admin.getByText(/^Sessions in November 2026/)).toBeVisible();
    await months.selectOption({ label: 'October' });
    await expect(admin.getByText('No attended sessions in October 2026.')).toBeVisible();
    await expect(admin.getByText(/^Sessions in/)).toHaveCount(0);
    await months.selectOption({ label: 'November' });
    await admin.getByRole('button', { name: /Nov 19, 2026.*Samurai Squad/ }).tap();
    await expect(admin.getByText(/^Sessions on Nov 19, 2026/)).toBeVisible();
  });
  expect(roster.markRequests).toHaveLength(0);
});
