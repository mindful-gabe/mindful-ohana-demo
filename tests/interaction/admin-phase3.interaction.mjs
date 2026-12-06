import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { classId } from './admin-fixture.mjs';
import { sampleStudent } from './fixture.mjs';
import { openAdmin, test } from './admin-support.mjs';

test('reads class capacity, filters spots left and opens the enrollment roster', async ({ page, roster, adminApi }, { project }) => {
  const admin = await openAdmin(page, roster.capture, project.name);
  const openClass = admin.getByRole('button', { name: /Thu 4pm Samurai Squad/ });

  await roster.capture('Class capacity from the TEST fixture', async () => {
    await expect(openClass).toContainText(/8\s*Capacity/);
    await expect(openClass).toContainText(/6\s*Enrolled/);
    await expect(openClass).toContainText(/2\s*Spots left/);
    await expect(admin.getByRole('button', { name: /Tue 4pm Samurai Squad/ })).toBeVisible();
  });
  await roster.capture('Show only classes with spots left', async () => {
    if (project.name === 'iphone') await admin.getByRole('button', { name: 'Filters', exact: true }).tap();
    await admin.getByRole('combobox', { name: 'Spot availability' }).selectOption('spots');
    await expect(openClass).toBeVisible();
    await expect(admin.getByRole('button', { name: /Tue 4pm Samurai Squad/ })).toHaveCount(0);
    if (await openClass.getAttribute('aria-expanded') === 'false') await openClass.tap();
    await expect(admin.getByRole('button', { name: sampleStudent, exact: true })).toBeVisible();
  });
  expect(adminApi.calls.length).toBeGreaterThan(0);
  expect(adminApi.calls.every(({ method }) => method === 'GET')).toBe(true);
  expect(roster.markRequests).toHaveLength(0);
});

test('runs attendance for a chosen range, then filters by student and class', async ({ page, roster, adminApi }, { project }) => {
  const admin = await openAdmin(page, roster.capture, project.name);

  await roster.capture('Open Attendance report through the Admin menu', async () => {
    await admin.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Admin menu' }).tap();
    await admin.getByRole('button', { name: /Attendance report Student and class/ }).tap();
    await expect(admin.getByRole('heading', { name: 'Attendance report' })).toBeVisible();
  });
  await roster.capture('Run the report for November 12 to 19', async () => {
    await admin.getByLabel('Start date').fill('2026-11-12');
    await admin.getByLabel('End date').fill('2026-11-19');
    await admin.getByRole('button', { name: 'Run report' }).tap();
    await expect(admin.getByRole('heading', { name: 'Nov 12, 2026 to Nov 19, 2026' })).toBeVisible();
    await expect(admin.getByRole('article')).toHaveCount(3);
  });
  await roster.capture('Filter the results to the student and Thursday class', async () => {
    if (project.name === 'iphone') await admin.getByRole('button', { name: 'Filters', exact: true }).tap();
    await admin.getByRole('combobox', { name: 'Student', exact: true }).selectOption({ label: sampleStudent });
    await admin.getByRole('combobox', { name: 'Class', exact: true }).selectOption(classId);
    const row = admin.getByRole('article', { name: /Sample Kid Alpha.*Thu 4pm Samurai Squad/ });
    await expect(admin.getByRole('article')).toHaveCount(1);
    await expect(row).toContainText(/Present\s*1.*Absent\s*1.*Unmarked\s*1.*Rate\s*50%/);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      admin.getByRole('button', { name: 'Download report CSV' }).tap(),
    ]);
    expect(download.suggestedFilename()).toBe('mima-attendance-2026-11-12-to-2026-11-19.csv');
    expect((await readFile(await download.path(), 'utf8')).replace(/^\uFEFF/, '').trimEnd().split('\r\n')).toEqual([
      'Start date,End date,Student,Class,Present,Absent,Unmarked,Rate',
      `2026-11-12,2026-11-19,${sampleStudent},Thu 4pm Samurai Squad,1,1,1,50%`,
    ]);
    await row.getByText('Session dates', { exact: true }).tap();
    await expect(row.getByText('Nov 19, 2026 · Present')).toBeVisible();
    await expect(row.getByText('Nov 12, 2026 · Absent')).toBeVisible();
  });
  expect(adminApi.calls.every(({ method }) => method === 'GET')).toBe(true);
  expect(roster.markRequests).toHaveLength(0);
});
