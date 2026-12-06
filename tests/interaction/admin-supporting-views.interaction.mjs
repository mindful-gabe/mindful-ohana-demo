import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { sampleStudent } from './fixture.mjs';
import { openAdmin, test } from './admin-support.mjs';

test('checks billing totals and coverage, searches guardians, and reads site settings', async ({ page, roster }, { project }) => {
  const admin = await openAdmin(page, roster.capture, project.name);
  const nav = admin.getByRole('navigation', { name: 'Admin sections' });
  const menu = () => nav.getByRole('button', { name: 'Admin menu', exact: true }).tap();
  await roster.capture('Compare billing totals and drill down to a student', async () => {
    await nav.getByRole('button', { name: 'Billing overview', exact: true }).tap();
    await expect(admin.getByRole('heading', { name: 'Billing overview' })).toBeVisible();
    const spark = admin.getByRole('row', { name: /^Spark/ });
    await expect(spark).toContainText('$125.00');
    await expect(spark.getByRole('cell').first()).toHaveText('1');
    const sparkPlans = spark.getByRole('button', { name: 'Spark', exact: true });
    await sparkPlans.tap();
    const plans = admin.getByRole('region', { name: 'Spark plans' });
    await expect(plans.getByRole('heading', { name: 'Spark plans' })).toBeFocused();
    await expect(plans.getByRole('status')).toHaveText('1 active plan');
    await expect(plans).toContainText('Sample Kid Alpha, Sample Kid Bravo');
    await expect(plans).toContainText('Thu 4pm Samurai Squad');
    await sparkPlans.tap();
    await expect(plans).toBeHidden();
    await admin.getByText('Review billing gaps', { exact: true }).tap();
    await expect(admin.getByText('Every active plan has coverage.', { exact: true })).toBeVisible();
    await expect(admin.getByText('Every active plan has a recorded rate.', { exact: true })).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      admin.getByRole('button', { name: 'Download billing coverage CSV', exact: true }).tap(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^mima-admin-billing-coverage-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = await readFile(await download.path(), 'utf8');
    expect(csv).toContain('Sample Family Plan,Sample Kid Alpha; Sample Kid Bravo,Spark,125.00,Thu 4pm Samurai Squad,No');
    expect(csv).not.toContain('example.invalid');
    await admin.getByRole('button', { name: 'View billing by student' }).tap();
    await admin.getByRole('searchbox', { name: 'Find a student' }).fill('Alpha');
    await expect(admin.getByRole('button', { name: sampleStudent, exact: true })).toBeVisible();
    await expect(admin.getByRole('button', { name: 'Sample Kid Bravo', exact: true })).toHaveCount(0);
    await expect(admin.getByText('Sample Family Plan')).toBeVisible();
    await expect(admin.getByText(/Thu 4pm Samurai Squad · From Nov 10, 2026/)).toBeVisible();
  });
  await roster.capture('Find guardian contacts by linked student and by guardian name', async () => {
    await menu();
    await admin.getByRole('button', { name: /^Guardian directory/ }).tap();
    const search = admin.getByRole('searchbox', { name: 'Student or guardian name' });
    const submit = admin.getByRole('button', { name: 'Search', exact: true });
    await search.fill('Alpha');
    await submit.tap();
    const guardian = admin.getByRole('article', { name: 'Sample Guardian' });
    await expect(guardian).toContainText('202-555-0143');
    await expect(guardian).toContainText('family@example.invalid');
    await expect(guardian).toContainText(sampleStudent);
    await expect(guardian).toContainText('Sample Kid Bravo');
    await expect(guardian.getByRole('link')).toHaveCount(0);
    await search.fill('Sample Guardian');
    await submit.tap();
    await expect(guardian).toBeVisible();
    await search.fill('Nobody Here');
    await submit.tap();
    await expect(admin.getByText('No guardians match this name.')).toBeVisible();
  });
  await roster.capture('Read current TEST flags and compare LIVE defaults', async () => {
    await menu();
    await admin.getByRole('button', { name: /^Settings & feature flags/ }).tap();
    await expect(admin.getByRole('columnheader', { name: /TEST Current site/ })).toBeVisible();
    await expect(admin.getByRole('columnheader', { name: /LIVE Defaults/ })).toBeVisible();
    const flag = admin.getByRole('row', { name: /MIMA_ROLLING_GENERATE/ });
    await expect(flag.getByRole('cell')).toHaveText(['Off', 'Off']);
    await admin.getByRole('button', { name: 'Refresh', exact: true }).tap();
    await expect(flag).toBeVisible();
    await admin.getByRole('button', { name: 'Back to Attendance' }).tap();
    await expect(admin).toBeHidden();
  });
  expect(roster.markRequests).toHaveLength(0);
});
