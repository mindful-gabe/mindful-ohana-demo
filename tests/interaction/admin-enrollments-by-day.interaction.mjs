import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { sampleStudent } from './fixture.mjs';
import { openAdmin, test } from './admin-support.mjs';

test('switches class days and opens the selected Airtable enrollment', async ({ page, roster }, { project }) => {
  const admin = await openAdmin(page, roster.capture, project.name);
  await page.evaluate(() => {
    window.print = () => { document.documentElement.dataset.printRequested = 'yes'; };
  });
  await roster.capture('Open weekday enrollments and switch from an empty class to Thursday', async () => {
    await admin.getByRole('button', { name: 'Admin menu', exact: true }).tap();
    await admin.getByRole('button', { name: /^Enrollments by day/ }).tap();
    const days = admin.getByRole('group', { name: 'Class day' });
    await days.getByRole('button', { name: 'Tuesday', exact: true }).tap();
    await expect(admin.getByRole('heading', { name: 'Tue 4pm Samurai Squad' })).toBeVisible();
    await expect(admin.getByText('No current enrollments for this class.')).toBeVisible();
    const exportRoster = admin.getByRole('button', { name: 'Download roster CSV' });
    await expect(exportRoster).toHaveCount(0);
    const preview = admin.getByRole('button', { name: 'Preview sign-in sheet', exact: true });
    await expect(preview).toHaveCount(0);
    await days.getByRole('button', { name: 'Monday', exact: true }).tap();
    await expect(admin.getByText('No scheduled classes on Monday.')).toBeVisible();
    await days.getByRole('button', { name: 'Thursday', exact: true }).tap();
    await expect(admin.getByRole('heading', { name: 'Thu 4pm Samurai Squad' })).toBeVisible();
    const card = admin.locator('.mima-admin-day-students li').filter({ hasText: sampleStudent });
    await expect(card.getByText('Enrolled!', { exact: true })).toBeVisible();
    await expect(card.locator('.mima-admin-day-portrait')).toHaveText('SK');
    await expect(card.locator('.mima-admin-day-belt')).toHaveAttribute('aria-label', 'No rank on file');
    const [download] = await Promise.all([page.waitForEvent('download'), exportRoster.tap()]);
    expect(download.suggestedFilename()).toBe('mima-class-roster-thursday-thu-4pm-samurai-squad.csv');
    const csv = await readFile(await download.path(), 'utf8');
    expect(csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n')).toEqual([
      'Day,Class,Student,Enrollment status',
      `Thursday,Thu 4pm Samurai Squad,${sampleStudent},Enrolled!`,
    ]);
    await preview.tap();
    const sheet = page.getByRole('dialog', { name: 'Class sign-in sheet', exact: true });
    await expect(sheet).toContainText('Thu 4pm Samurai Squad · Thursday');
    await expect(sheet.getByRole('rowheader', { name: sampleStudent })).toBeVisible();
    await expect(sheet.getByRole('rowheader', { name: 'Added at the door' })).toHaveCount(3);
    await expect(sheet.getByRole('cell', { name: 'Blank Here box' })).toHaveCount(1);
    const print = sheet.getByRole('button', { name: 'Print sign-in sheet', exact: true });
    await print.tap();
    await expect(page.locator('html')).toHaveAttribute('data-print-requested', 'yes');
    await page.emulateMedia({ media: 'print' });
    await expect(admin).toBeHidden();
    await expect(print).toBeHidden();
    await expect(sheet.getByRole('table')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
    await sheet.getByRole('button', { name: 'Close preview', exact: true }).tap();
    await expect(sheet).toBeHidden();
    await card.getByRole('button', { name: sampleStudent }).tap();
    await expect(admin.getByRole('tab', { name: 'Enrollments', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(admin.getByText('Nov 10, 2026', { exact: false })).toBeVisible();
  });
  expect(roster.markRequests).toHaveLength(0);
});
