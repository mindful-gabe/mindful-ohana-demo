import { expect } from '@playwright/test';
import { openAdmin, test as adminTest } from './admin-support.mjs';
import { installNewScreensFixture, registeredStatusRoutes, trialsRegistered } from './admin-new-screens-fixture.mjs';

const test = adminTest.extend({
  newScreensEnabled: [true, { option: true }],
  newScreensApi: [async ({ page, adminApi, newScreensEnabled }, use) => {
    // Explicit dependency ensures our overlay is registered after adminApi.
    expect(adminApi).toBeTruthy();
    await use(await installNewScreensFixture(page, newScreensEnabled));
  }, { auto: true }],
});

// Measure every rendered control, including controls reached by scrolling on
// iPhone. No writes, CSV downloads, calls, messages or flag changes are needed.
async function targets44(scope) {
  const controls = scope.locator('button:visible, input:visible, select:visible, summary:visible');
  expect(await controls.count(), 'Touch audit must include controls').toBeGreaterThan(0);
  for (const control of await controls.all()) {
    await control.scrollIntoViewIfNeeded();
    const label = await control.evaluate((element) =>
      (element.getAttribute('aria-label') || element.textContent || element.tagName).trim().replace(/\s+/g, ' '));
    const box = await control.boundingBox();
    expect(box, label).not.toBeNull();
    expect(box.width, `${label}: width`).toBeGreaterThanOrEqual(44);
    expect(box.height, `${label}: height`).toBeGreaterThanOrEqual(44);
  }
}

async function menu(admin) {
  await admin.getByRole('navigation', { name: 'Admin sections', exact: true })
    .getByRole('button', { name: 'Admin menu', exact: true }).tap();
}

async function statusesRead(calls) {
  await expect.poll(() => registeredStatusRoutes.every((name) => calls.includes(`${name}/status`))).toBe(true);
}

const screens = [
  { group: 'classes-attendance', label: 'Attendance trends', region: 'Attendance trends', status: '1 enrollment', route: 'attendance-trends' },
  { group: 'students-families', label: 'Contacts directory', region: 'Contacts directory', status: '1 student', route: 'contacts' },
  { group: 'setup-health', label: 'Feature flags', region: 'Feature flags', status: '1 of 1 flag shown.', route: 'feature-flags' },
];

test('enabled screens open from grouped Admin and Back returns to grouped home', async ({ page, roster, newScreensApi }, info) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const admin = await openAdmin(page, roster.capture, info.project.name);
  await statusesRead(newScreensApi);
  await menu(admin);
  const home = admin.getByRole('region', { name: 'Admin menu', exact: true });
  const tiles = home.locator('[data-admin-home-tile]');
  await expect(tiles).toHaveCount(5);
  expect(await tiles.count()).toBeLessThanOrEqual(5);
  await targets44(home);

  // Open all four primary groups, even those without a new screen.
  for (const [id, heading] of [
    ['today', 'Today'], ['students-families', 'Students & families'],
    ['classes-attendance', 'Classes & attendance'], ['billing', 'Billing'],
  ]) {
    await home.locator(`[data-admin-home-tile="${id}"]`).tap();
    await expect(home.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await targets44(home);
    await home.getByRole('button', { name: 'All sections', exact: true }).tap();
    await expect(tiles).toHaveCount(5);
  }

  for (const screen of screens) {
    await roster.capture(`Open ${screen.label} through grouped Admin`, async () => {
      await home.locator(`[data-admin-home-tile="${screen.group}"]`).tap();
      await targets44(home);
      await home.getByRole('button', { name: new RegExp(`^${screen.label}\\b`) }).tap();
      const region = admin.getByRole('region', { name: screen.region, exact: true });
      await expect(region.getByRole('heading', { name: screen.label, exact: true })).toBeVisible();
      // Heading alone can be present while a report has failed or is loading.
      await expect(region.getByRole('status')).toHaveText(screen.status);
      expect(newScreensApi).toContain(screen.route);
      await targets44(region);
    });
    await roster.capture(`Back from ${screen.label} to grouped home`, async () => {
      // AdminBoard registers real browser Back with platform/backNav.
      await page.goBack();
      await expect(home).toBeVisible();
      await expect(tiles).toHaveCount(5);
      await expect(admin.getByRole('heading', { name: screen.label, exact: true })).toHaveCount(0);
    });
  }

  if (trialsRegistered) {
    // A future registered destination must be reachable, rather than silently
    // skipped because its button failed to render. Search also handles More.
    await home.getByRole('searchbox', { name: 'Find a screen', exact: true }).fill('Trials');
    await home.getByRole('button', { name: /^Trials & waitlist\b/ }).tap();
    await expect(admin.getByRole('heading', { name: 'Trials & waitlist', exact: true })).toBeVisible();
    await targets44(admin.getByRole('main'));
    await page.goBack();
    await expect(tiles).toHaveCount(5);
  } else {
    info.annotations.push({ type: 'base limitation', description: 'Trials & waitlist is not registered in AdminMenu on this base.' });
    expect(newScreensApi.filter((path) => path.startsWith('trials-waitlist'))).toEqual([]);
  }
  await targets44(admin.getByRole('navigation', { name: 'Admin sections', exact: true }));
  expect(roster.markRequests).toHaveLength(0);
  expect(errors).toEqual([]);
});

test.describe('all new feature gates off', () => {
  test.use({ newScreensEnabled: false });
  test('keeps the flat Admin menu without new entries or report reads', async ({ page, roster, newScreensApi }, info) => {
    test.setTimeout(90_000);
    const admin = await openAdmin(page, roster.capture, info.project.name);
    await statusesRead(newScreensApi);
    await menu(admin);
    await expect(admin.locator('.mima-admin-home')).toHaveCount(0);
    const flat = admin.locator('.mima-admin-destinations');
    await expect(flat).toBeVisible();
    await expect(flat.getByRole('button', { name: /^Rate Card\b/ })).toBeVisible();
    await expect(flat.getByRole('button', { name: /^Students\b/ })).toBeVisible();
    for (const label of ['Attendance trends', 'Contacts directory', 'Feature flags', 'Trials & waitlist']) {
      await expect(flat.getByRole('button', { name: new RegExp(`^${label}\\b`) })).toHaveCount(0);
    }
    // The legacy Settings & feature flags entry remains available.
    await expect(flat.getByRole('button', { name: /^Settings & feature flags\b/ })).toBeVisible();
    await targets44(flat);
    expect(newScreensApi.every((path) => path.endsWith('/status'))).toBe(true);
    expect(roster.markRequests).toHaveLength(0);
  });
});
