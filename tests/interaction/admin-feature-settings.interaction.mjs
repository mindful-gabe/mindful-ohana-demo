import { expect } from '@playwright/test';
import { openAdmin, test } from './admin-support.mjs';
import { origin } from './fixture.mjs';

test('searches and compares read-only TEST and LIVE feature settings', async ({ page, roster, adminApi }, info) => {
  let currentSite = 'TEST';
  await page.route(`${origin}/admin-api/feature-settings`, async (route) => {
    expect(route.request().method()).toBe('GET');
    const response = await adminApi.request('feature-settings');
    expect(response.ok).toBe(true);
    const settings = await response.json();
    settings.currentSite = currentSite;
    Object.assign(settings.flags.find(({ name }) => name === 'MIMA_OFFICE'), { TEST: true, LIVE: false });
    await route.fulfill({ json: settings });
  });
  const admin = await openAdmin(page, roster.capture, info.project.name);
  await roster.capture('Compare feature settings and refresh without clearing filters', async () => {
    await admin.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Admin menu', exact: true }).tap();
    await admin.getByRole('main').getByRole('button', { name: /^Settings & feature flags/ }).tap();

    const table = admin.getByRole('table', { name: 'TEST and LIVE feature flag comparison' });
    await expect(table.getByRole('columnheader', { name: /TEST Current site/ })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: /LIVE Defaults/ })).toBeVisible();
    const search = admin.getByRole('searchbox', { name: 'Find a feature' });
    await search.tap();
    await search.fill('office mode');
    await table.getByRole('rowheader', { name: /Office mode/ }).waitFor();
    await expect(admin.getByRole('status')).toHaveText(/^1 of /);
    await expect(table.getByRole('cell')).toHaveText(['On', 'Off']);
    const differences = admin.getByText('Differences only', { exact: true });
    await differences.tap();
    await expect(admin.getByRole('checkbox', { name: 'Differences only' })).toBeChecked();
    await page.screenshot({ path: info.outputPath('feature-settings.png'), scale: 'css', caret: 'hide' });

    await search.fill('MIMA_ROLLING_GENERATE');
    await expect(admin.getByText('No flags match these filters.')).toBeVisible();
    await differences.tap();
    await expect(table.getByRole('cell')).toHaveText(['Off', 'Off']);
    currentSite = 'LIVE';
    await admin.getByRole('button', { name: 'Refresh', exact: true }).tap();
    await expect(table.getByRole('columnheader', { name: /LIVE Current site/ })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: /TEST Defaults/ })).toBeVisible();
    await expect(search).toHaveValue('MIMA_ROLLING_GENERATE');
  });
  expect(roster.markRequests).toHaveLength(0);
});
