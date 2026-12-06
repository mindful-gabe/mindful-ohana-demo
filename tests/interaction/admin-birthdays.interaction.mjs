import { expect, test } from '@playwright/test';
import { build } from 'vite';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { openAdmin, test as adminTest } from './admin-support.mjs';
import { installNewScreensFixture } from './admin-new-screens-fixture.mjs';
import { origin } from './fixture.mjs';
import { birthdayReport } from '../admin-birthdays.fixture.ts';

// Standalone cases need no registration edits. Host cases below require the documented patch.
// Vite builds a test-only entry in memory.
// Session storage and file download plumbing are isolated; the feature, hook, API client,
// filtering, CSV builder and CSS are the real modules. No service calls leave page.route.
let assets;
test.beforeAll(async () => {
  const result = await build({
    configFile: false, root: process.cwd(), logLevel: 'silent',
    esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
    plugins: [{
      name: 'birthdays-fixture-plumbing', enforce: 'pre',
      resolveId(source, importer) {
        if (!importer || !source.startsWith('.')) return;
        const resolved = path.resolve(path.dirname(importer), source).replace(/\.(tsx?|jsx?)$/, '');
        if (resolved === path.resolve('src/state/store')) return '\0birthdays-store';
        if (resolved === path.resolve('src/ui/OfficePrint')) return '\0birthdays-download';
      },
      load(id) {
        if (id === '\0birthdays-store') return 'export const deviceSession = { peek: () => ({ token: "fixture-device", expiresAt: Date.now() + 60000 }) };';
        if (id === '\0birthdays-download') return `export function downloadCsv(name, csv) {
          const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
          const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
        }`;
      },
    }],
    build: { write: false, minify: false, rollupOptions: { input: path.resolve('tests/interaction/admin-birthdays.entry.tsx') } },
  });
  const output = (Array.isArray(result) ? result : [result]).flatMap((item) => item.output);
  assets = new Map(output.map((item) => [item.fileName, item.type === 'chunk' ? item.code : item.source]));
});

async function open(page, { enabled = true, failOnce = false, denied = false } = {}) {
  const calls = [];
  const report = birthdayReport();
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/admin-api/')) {
      expect(route.request().method()).toBe('GET'); calls.push(url.pathname);
      expect(url.pathname).toMatch(/^\/admin-api\/birthdays(?:\/status)?$/);
      if (denied) return route.fulfill({ status: 403, json: { error: 'admin_request_failed' } });
      if (url.pathname.endsWith('/status')) return route.fulfill({ json: { enabled } });
      if (failOnce) { failOnce = false; return route.fulfill({ status: 503, json: { error: 'admin_request_failed' } }); }
      return route.fulfill({ json: report });
    }
    if (url.pathname === '/') {
      const scripts = [...assets.keys()].filter((name) => name.endsWith('.js')).map((name) => `<script type="module" src="/${name}"></script>`).join('');
      const styles = [...assets.keys()].filter((name) => name.endsWith('.css')).map((name) => `<link rel="stylesheet" href="/${name}">`).join('');
      return route.fulfill({ contentType: 'text/html', body: `<meta name="viewport" content="width=device-width,initial-scale=1">${styles}<div id="app"></div>${scripts}` });
    }
    const file = assets.get(url.pathname.slice(1));
    if (file !== undefined) return route.fulfill({ contentType: url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript', body: file });
    return route.abort();
  });
  await page.goto('http://birthdays.fixture.invalid');
  return calls;
}
async function layout(page) {
  const feature = page.locator('.mima-admin-birthdays');
  const small = await feature.locator('button:visible, select:visible, input:visible').evaluateAll((elements) => elements.flatMap((element) => {
    const box = element.getBoundingClientRect(); return box.width < 44 || box.height < 44 ? [element.getAttribute('aria-label') || element.textContent] : [];
  }));
  expect(small).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('birthdays filters, student jump, CSV, 44px controls and no overflow on all touch projects', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  const calls = await open(page);
  const feature = page.locator('.mima-admin-birthdays');
  await expect(feature.getByRole('status')).toHaveText('3 birthdays');
  await expect(feature.locator('h3')).toHaveText(['November 18', 'November 22', 'December 18']);
  await expect(feature.locator('h4')).toHaveText(['Sample Alpha', 'Sample Bravo', 'Sample Charlie']);
  await expect(feature.getByText('No birthday on file', { exact: true })).toBeVisible();
  await layout(page);
  await feature.getByLabel('Day', { exact: true }).selectOption('Monday');
  await feature.getByLabel('Class', { exact: true }).selectOption('fixture-monday');
  await expect(feature.getByRole('status')).toHaveText('1 birthday');
  await feature.getByRole('button', { name: 'Sample Alpha', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Sample Alpha', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Back to list' }).tap();
  await expect(feature.getByLabel('Day', { exact: true })).toHaveValue('Monday');
  const [download] = await Promise.all([page.waitForEvent('download'), feature.getByRole('button', { name: 'Download CSV' }).tap()]);
  expect(download.suggestedFilename()).toBe('birthdays-2026-11-18.csv');
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain('Sample Alpha'); expect(csv).toContain('11-18');
  for (const value of ['Sample Bravo', 'Sample Charlie', '2018', 'fixture-only']) expect(csv).not.toContain(value);
  await feature.getByLabel('Class', { exact: true }).selectOption('fixture-tuesday');
  await expect(feature.getByRole('status')).toHaveText('0 birthdays');
  await expect(feature.getByRole('button', { name: 'Download CSV' })).toBeDisabled();
  await feature.getByLabel('Day', { exact: true }).selectOption('Tuesday');
  await expect(feature.getByRole('status')).toHaveText('2 birthdays');
  await layout(page);
  expect(calls).toEqual(['/admin-api/birthdays/status', '/admin-api/birthdays']);
  expect(errors).toEqual([]);
});

test('flag off hides birthdays and avoids report requests', async ({ page }) => {
  const calls = await open(page, { enabled: false });
  await expect.poll(() => calls.length).toBe(1);
  await expect(page.locator('.mima-admin-birthdays')).toHaveCount(0);
  expect(calls).toEqual(['/admin-api/birthdays/status']);
});

test('a failed read retries and no matches disables CSV', async ({ page }) => {
  await open(page, { failOnce: true });
  await page.getByRole('button', { name: 'Retry birthdays' }).tap();
  await expect(page.getByRole('status')).toHaveText('3 birthdays');
  await page.getByLabel('Day', { exact: true }).selectOption('Friday');
  await expect(page.getByText('No birthdays match this window and these filters.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download CSV' })).toBeDisabled();
  await layout(page);
});

test('denied sessions return to the gate without student rows', async ({ page }) => {
  await open(page, { denied: true });
  await expect(page.locator('body')).toHaveAttribute('data-denied', 'true');
  await expect(page.locator('.mima-admin-birthdays h4')).toHaveCount(0);
});

// Host registration coverage.
// admin-support inherits the repaired support.mjs launch sign-in on all three projects.
const hostTest = adminTest.extend({
  birthdayEnabled: [true, { option: true }],
  birthdayApi: [async ({ page, adminApi, birthdayEnabled }, use) => {
    expect(adminApi).toBeTruthy();
    await installNewScreensFixture(page, true);
    const calls = [];
    await page.route(`${origin}/admin-api/birthdays{,/status}`, async (route) => {
      expect(route.request().method()).toBe('GET');
      const path = new URL(route.request().url()).pathname; calls.push(path);
      if (path.endsWith('/status')) return route.fulfill({ json: { enabled: birthdayEnabled } });
      expect(birthdayEnabled).toBe(true);
      return route.fulfill({ json: birthdayReport() });
    });
    await use(calls);
  }, { auto: true }],
});

hostTest('Birthdays opens from Today and browser Back returns to Admin home', async ({ page, roster, birthdayApi }, info) => {
  hostTest.setTimeout(120_000);
  const admin = await openAdmin(page, roster.capture, info.project.name);
  await admin.getByRole('navigation', { name: 'Admin sections', exact: true }).getByRole('button', { name: 'Admin menu', exact: true }).tap();
  const home = admin.getByRole('region', { name: 'Admin menu', exact: true });
  await home.locator('[data-admin-home-tile="today"]').tap();
  await home.getByRole('button', { name: /^Birthdays\b/ }).tap();
  await expect(admin.locator('.mima-admin-birthdays').getByRole('status')).toHaveText('3 birthdays');
  await layout(page);
  await page.goBack();
  await expect(home).toBeVisible();
  expect(birthdayApi).toContain('/admin-api/birthdays');
  expect(roster.markRequests).toHaveLength(0);
});

hostTest.describe('host flag off', () => {
  hostTest.use({ birthdayEnabled: false });
  hostTest('hides the menu destination and never requests a report', async ({ page, roster, birthdayApi }, info) => {
    hostTest.setTimeout(90_000);
    const admin = await openAdmin(page, roster.capture, info.project.name);
    await expect.poll(() => birthdayApi.length).toBe(1);
    await admin.getByRole('navigation', { name: 'Admin sections', exact: true }).getByRole('button', { name: 'Admin menu', exact: true }).tap();
    await admin.getByRole('region', { name: 'Admin menu', exact: true }).getByRole('searchbox', { name: 'Find a screen', exact: true }).fill('Birthdays');
    await expect(admin.getByRole('button', { name: /^Birthdays\b/ })).toHaveCount(0);
    expect(birthdayApi).toEqual(['/admin-api/birthdays/status']);
    expect(roster.markRequests).toHaveLength(0);
  });
});
