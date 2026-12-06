import { expect } from '@playwright/test';
import { classId, sampleId } from './admin-fixture.mjs';
import { origin, sampleStudent } from './fixture.mjs';
import { openAdmin, test } from './admin-support.mjs';

const paused = {
  id: 'recDemoDKrFIWBwhy', studentId: sampleId, studentName: sampleStudent,
  classId, className: 'Thu 4pm Samurai Squad', status: 'Enrolled! - Paused', statusGroup: 'Paused (spot held)',
  pauseStart: '2026-11-12', pauseEnd: '2026-11-19',
};

test('finds upcoming pause returns and opens the matching enrollment', async ({ page, roster }, { project }) => {
  await page.route((url) => url.href === `${origin}/admin-api/enrollments?scope=current`, async (route) => {
    expect(route.request().method()).toBe('GET');
    await route.fulfill({ json: [
      paused,
      { ...paused, id: 'boundary', studentName: 'Sample Return Boundary', pauseEnd: '2026-12-03', statusGroup: 'Active', status: 'Enrolled!' },
      { ...paused, id: 'longer', studentName: 'Sample Later Return', pauseEnd: '2026-12-04' },
      { ...paused, id: 'missing', studentName: 'Sample Missing End', pauseEnd: null },
      { ...paused, id: 'overdue', studentName: 'Sample Overdue', pauseEnd: '2026-11-18' },
      { ...paused, id: 'planned', studentName: 'Sample Future Pause', pauseStart: '2026-11-19', pauseEnd: '2026-11-26', statusGroup: 'Active', status: 'Enrolled!' },
    ] });
  });
  const admin = await openAdmin(page, roster.capture, project.name);
  await roster.capture('Review pauses ending soon or needing a date check', async () => {
    await admin.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Admin menu', exact: true }).tap();
    await admin.getByRole('main').getByRole('button', { name: /^Pause returns/ }).tap();
    const upcoming = admin.getByRole('region', { name: 'Returning soon' });
    const review = admin.getByRole('region', { name: 'Needs review' });
    await expect(upcoming.getByRole('button')).toHaveText([sampleStudent, 'Sample Return Boundary']);
    await expect(upcoming).toContainText('Dec 3, 2026');
    await expect(review.getByRole('button')).toHaveText(['Sample Missing End', 'Sample Overdue']);
    await expect(review).toContainText('Pause end date missing');
    await expect(admin.getByText('Sample Later Return')).toHaveCount(0);
    await expect(admin.getByText('Sample Future Pause')).toHaveCount(0);
    await upcoming.getByRole('button', { name: sampleStudent }).tap();
    await expect(admin.getByRole('tab', { name: 'Enrollments', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(admin.locator('#admin-enrollment-recDemoDKrFIWBwhy')).toHaveJSProperty('open', true);
  });
  expect(roster.markRequests).toHaveLength(0);
});
