import { expect } from '@playwright/test';
import { openAdmin, test as adminTest } from './admin-support.mjs';
import { tourAdmin } from './admin-journey.mjs';
import { installNewScreensFixture } from './admin-new-screens-fixture.mjs';

const test = adminTest.extend({
  // The tour covers the classic flat menu: answer the newer feature gates as off
  // (their status routes are not in the base admin fixture and would 404).
  newScreensOff: [async ({ page, adminApi }, use) => {
    expect(adminApi).toBeTruthy();
    await use(await installNewScreensFixture(page, false));
  }, { auto: true }],
  browserErrors: [async ({ page }, use) => {
    const errors = [];
    const onConsole = (message) => {
      if (message.type() === 'error') errors.push(`Console error: ${message.text()}`);
    };
    const onPageError = (error) => errors.push(`Uncaught browser error: ${error.message}`);
    // Name the failing URL so a 404 is actionable (console text omits it).
    const onResponse = (response) => {
      if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${new URL(response.url()).pathname}`);
    };
    page.on('console', onConsole);
    page.on('response', onResponse);
    page.on('pageerror', onPageError);
    try {
      await use(errors);
    } finally {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      page.off('response', onResponse);
      expect(errors, 'Admin tour must finish without browser errors').toEqual([]);
    }
  }, { auto: true }],
});

async function checkTapTargets(admin, view) {
  const undersized = await admin.locator('button:enabled, input:enabled, select:enabled, summary, a[href]').evaluateAll((elements) =>
    elements.flatMap((element) => {
      const target = element.matches('input[type="checkbox"]') ? element.closest('label') ?? element : element;
      if (!target.getClientRects().length || getComputedStyle(target).visibility !== 'visible') return [];
      const { width, height } = target.getBoundingClientRect();
      return width >= 44 && height >= 44 ? [] : [{
        label: element.getAttribute('aria-label') ?? element.textContent?.trim(),
        width: Math.round(width), height: Math.round(height),
      }];
    }));
  expect.soft(undersized, `${view} tap targets must be at least 44 × 44`).toEqual([]);
}

// v1.14.24 (Claude Code): no Admin view may scroll the whole page sideways (wide tables must scroll inside their own box).
async function checkNoSideScroll(page, view) {
  const wide = await page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (!r.width || r.right <= w + 1) continue;
      let clipped = false;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const ox = getComputedStyle(a).overflowX;
        if (ox !== 'visible' && a.getBoundingClientRect().right <= w + 1) { clipped = true; break; }
      }
      if (!clipped) out.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} right=${Math.round(r.right)}`);
    }
    return { scroll: document.documentElement.scrollWidth - w, wide: out.slice(0, 5) };
  });
  expect.soft(wide, `${view} must not scroll the page sideways`).toEqual({ scroll: 0, wide: [] });
}

test.use({ mockSquare: true, reviewRosters: true });

test('taps through every Admin view without browser errors', async ({ page, roster }, { project }) => {
  const admin = await openAdmin(page, roster.capture, project.name);
  await tourAdmin(admin, project.name, (view) => roster.capture(view, async () => {
    await expect(admin).toBeVisible();
    await checkTapTargets(admin, view);
    await checkNoSideScroll(page, view);
    if (view === 'student-attendance-history') {
      const day = admin.getByRole('button', { name: /Nov 19, 2026.*Samurai Squad/ });
      await day.tap();
      await expect(day).toHaveAttribute('aria-pressed', 'true');
      await expect(admin.getByText('Sessions on Nov 19, 2026', { exact: false })).toBeVisible();
    }
  }));
  await roster.capture('Read the Data Health counts and expand their lists', async () => {
    await admin.getByRole('button', { name: 'Admin menu', exact: true }).tap();
    await admin.getByRole('button', { name: /^Data Health/ }).tap();
    await expect(admin.getByRole('heading', { name: 'Data Health', exact: true })).toBeVisible();
    const issues = admin.locator('.mima-admin-health-check');
    await expect(issues).toHaveCount(5);
    await expect(issues.locator('summary').filter({ hasText: 'Checking' })).toHaveCount(0);
    const dob = issues.filter({ hasText: 'Students missing date of birth' });
    await expect(dob.locator('summary')).toHaveText(/date of birth\s*1/);
    await dob.locator('summary').tap();
    await expect(dob.getByRole('button', { name: 'Sample Kid Bravo' })).toBeVisible();
    const mismatches = issues.filter({ hasText: 'Square spot mismatches' });
    await mismatches.locator('summary').tap();
    await expect(mismatches.getByText('Square: 1 · Airtable: 0')).toBeVisible();
    await checkTapTargets(admin, 'Data Health');
    await mismatches.getByRole('button', { name: 'Tue 4pm Samurai Squad' }).tap();
    await expect(admin.getByRole('heading', { name: 'Class availability' })).toBeVisible();
    await expect(admin.getByRole('button', { name: /Tue 4pm Samurai Squad/ })).toHaveAttribute('aria-expanded', 'true');
  });
  await admin.getByRole('button', { name: 'Back to Attendance' }).tap();
  await expect(admin).toBeHidden();
  expect(roster.markRequests).toHaveLength(0);
});
