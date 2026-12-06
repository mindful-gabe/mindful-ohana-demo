import { expect } from '@playwright/test';
import { openAdmin, test } from './admin-support.mjs';
import { sampleStudent } from './fixture.mjs';

test('jumps from any Admin page and returns to the original filters', async ({ page, roster }, { project }) => {
  const admin = await openAdmin(page, roster.capture, project.name);
  const nav = admin.getByRole('navigation', { name: 'Admin sections' });
  const search = admin.getByRole('searchbox', { name: 'Search student names' });
  const profile = admin.locator('.mima-admin-profile-heading');

  await roster.capture('Jump to a student from Billing by student', async () => {
    await nav.getByRole('button', { name: 'Billing', exact: true }).tap();
    await expect(admin.getByRole('heading', { name: 'Billing by student' })).toBeVisible();
    const localFilter = admin.getByRole('searchbox', { name: 'Find a student', exact: true });
    await localFilter.fill('Alpha');
    await admin.getByRole('button', { name: 'Student search', exact: true }).tap();
    await expect(search).toBeFocused();
    await expect(admin.getByText(/Enter at least two characters/)).toBeVisible();
    await search.fill('bravo');
    await admin.getByRole('button', { name: /Sample Kid Bravo Student/ }).tap();
    await expect(profile.getByRole('heading', { name: 'Sample Kid Bravo' })).toBeFocused();
  });
  await roster.capture('Use the keyboard jump and go back twice', async () => {
    await page.keyboard.press('Control+k');
    await expect(search).toBeFocused();
    await search.fill('alpha');
    const result = admin.getByRole('button', { name: /Sample Kid Alpha Student/ });
    await expect(result).toBeVisible();
    await search.press('ArrowDown');
    await expect(result).toBeFocused();
    await result.press('Escape');
    await expect(result).toBeHidden();
    await expect(admin).toBeVisible();
    await page.keyboard.press('Control+k');
    await expect(result).toBeVisible();
    await search.press('Enter');
    await expect(profile.getByRole('heading', { name: sampleStudent })).toBeFocused();
    await profile.getByRole('button', { name: 'Back to list' }).tap();
    await expect(profile.getByRole('heading', { name: 'Sample Kid Bravo' })).toBeVisible();
    await profile.getByRole('button', { name: 'Back to list' }).tap();
    await expect(admin.getByRole('searchbox', { name: 'Find a student', exact: true })).toHaveValue('Alpha');
  });
  expect(roster.markRequests).toHaveLength(0);
});
