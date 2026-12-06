import { expect } from '@playwright/test';
import { openAdmin, test } from './admin-support.mjs';

test('filters the read-only Square store catalog', async ({ page, roster }, { project }) => {
  const admin = await openAdmin(page, roster.capture, project.name);
  await roster.capture('Open the catalog and filter by rentals', async () => {
    await admin.getByRole('button', { name: 'Admin menu', exact: true }).tap();
    await admin.getByRole('button', { name: /^Square store catalog/ }).tap();
    if (project.name === 'iphone') await admin.getByRole('button', { name: 'Filters', exact: true }).tap();
    await admin.getByLabel('Category').selectOption('Rentals');
    const dayRental = admin.getByRole('article', { name: 'One-day uniform rental' });
    await expect(dayRental.getByText('$10.00 · Studio price')).toBeVisible();
    const monthRental = admin.getByRole('article', { name: 'Gi rental · 1 month' });
    await expect(monthRental.getByText('Square check off')).toBeVisible();
    await expect(monthRental.getByText('Price unavailable')).toBeVisible();
  });
  await roster.capture('Search for pending gear and check the empty state', async () => {
    await admin.getByLabel('Category').selectOption('Uniforms & gear');
    const search = admin.getByRole('searchbox', { name: 'Find a product' });
    await search.tap();
    await search.fill('kid-sized belt');
    await expect(admin.getByRole('article', { name: 'Kid-sized belt' }).getByText('Pending setup')).toBeVisible();
    await expect(admin.getByRole('article')).toHaveCount(1);
    await search.fill('no such product');
    await expect(admin.getByText('No products match these filters.')).toBeVisible();
  });
  expect(roster.markRequests).toHaveLength(0);
});
