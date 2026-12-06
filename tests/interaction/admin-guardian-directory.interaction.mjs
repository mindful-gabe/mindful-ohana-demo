import { expect } from '@playwright/test';
import { openAdmin, test } from './admin-support.mjs';

test('finds read-only guardian contacts by student and guardian name', async ({ page, roster }, info) => {
  const admin = await openAdmin(page, roster.capture, info.project.name);
  await roster.capture('Find and clear guardian contacts', async () => {
    await admin.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Admin menu', exact: true }).tap();
    await admin.getByRole('main').getByRole('button', { name: /^Guardian directory/ }).tap();
    const input = admin.getByRole('searchbox', { name: 'Student or guardian name' });
    const search = admin.getByRole('button', { name: 'Search', exact: true });
    await expect(search).toBeDisabled();
    await input.tap();
    await input.fill('Alpha');
    await search.tap();

    const guardian = admin.getByRole('article', { name: 'Sample Guardian' });
    await expect(admin.getByRole('status')).toHaveText('1 guardian found for “Alpha”.');
    await expect(guardian).toContainText('202-555-0143');
    await expect(guardian).toContainText('family@example.invalid');
    await expect(guardian.getByRole('listitem')).toHaveText(['Sample Kid Alpha', 'Sample Kid Bravo']);
    await expect(guardian.getByRole('link')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('guardian-directory.png'), scale: 'css', caret: 'hide' });

    await input.fill('Sample Guardian');
    await search.tap();
    await expect(admin.getByRole('status')).toHaveText('1 guardian found for “Sample Guardian”.');
    await input.fill('Nobody Here');
    await search.tap();
    await expect(admin.getByRole('status')).toHaveText('No guardians match this name.');
    await admin.getByRole('button', { name: 'Clear search' }).tap();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
    await expect(guardian).toHaveCount(0);
    await expect(search).toBeDisabled();
  });
  expect(roster.markRequests).toHaveLength(0);
});
