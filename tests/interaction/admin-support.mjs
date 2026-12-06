import { expect } from '@playwright/test';
import { adminFixture } from './admin-fixture.mjs';
import { origin } from './fixture.mjs';
import { enterCoachMode, test as rosterTest } from './support.mjs';

export const test = rosterTest.extend({
  mockSquare: [false, { option: true }],
  reviewRosters: [false, { option: true }],
  phoneSignInOnLaunch: true,
  adminApi: [async ({ page, mockSquare, reviewRosters }, use) => {
    const fixture = adminFixture({ fullStudent: true, mockSquare, reviewRosters });
    // The nightly harness sets up the signed mock device and coach sessions.
    await page.route(`${origin}/api/office/status`, async (route) => {
      const response = await route.fetch({ maxRedirects: 0 });
      expect(response.ok()).toBe(true);
      // adminOffice off: these scenarios open Admin from its own tile (with Office inside Admin the Office tile is the way in).
      await route.fulfill({ json: { ...await response.json(), adminApp: true, adminOffice: false } });
    });
    await page.route(`${origin}/admin-api/**`, async (route) => {
      const request = route.request();
      expect(request.method()).toBe('GET');
      const response = await fixture.handle(new Request(request.url(), { headers: await request.allHeaders() }));
      await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
    });
    await use(fixture);
    expect(fixture.calls.length).toBeGreaterThan(0);
    expect(fixture.calls.every(({ method }) => method === 'GET')).toBe(true);
  }, { auto: true }],
});

export async function openAdmin(page, capture, project) {
  // The shared launch helper signs in personally on every project. The iPad
  // still enters Coach Mode here; the phone is already in it after launch.
  await enterCoachMode(page, capture, project);
  await expect(page.getByRole('button', { name: 'Coach Mode · Gabe is on.', exact: true })).toBeVisible();
  const admin = page.getByRole('dialog', { name: 'MiMA Admin', exact: true });
  await capture('Open Admin from Coach tools', async () => {
    await page.getByTestId('coach-menu').tap();
    await page.getByTestId('admin-app-tile').tap();
    await expect(admin.getByRole('heading', { name: 'Class availability' })).toBeVisible();
  });
  return admin;
}
