import { expect, test } from '@playwright/test';
import { build } from 'vite';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { waitlistReport } from '../admin-waitlist.fixture.ts';

// No registration edits are needed to run this suite. Vite builds a test-only entry in memory.
// Session storage and file download plumbing are isolated; the feature, hook, API client,
// filtering, CSV builder and CSS are the real modules. No service calls leave page.route.
let assets;
test.beforeAll(async () => {
  const result = await build({
    configFile: false, root: process.cwd(), logLevel: 'silent',
    esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
    plugins: [{
      name: 'waitlist-fixture-plumbing', enforce: 'pre',
      resolveId(source, importer) {
        if (!importer || !source.startsWith('.')) return;
        const resolved = path.resolve(path.dirname(importer), source).replace(/\.(tsx?|jsx?)$/, '');
        if (resolved === path.resolve('src/state/store')) return '\0waitlist-store';
        if (resolved === path.resolve('src/ui/OfficePrint')) return '\0waitlist-download';
      },
      load(id) {
        if (id === '\0waitlist-store') return 'export const deviceSession = { peek: () => ({ token: "fixture-device", expiresAt: Date.now() + 60000 }) };';
        if (id === '\0waitlist-download') return `export function downloadCsv(name, csv) {
          const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
          const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
        }`;
      },
    }],
    build: { write: false, minify: false, rollupOptions: { input: path.resolve('tests/interaction/admin-waitlist.entry.tsx') } },
  });
  const output = (Array.isArray(result) ? result : [result]).flatMap((item) => item.output);
  assets = new Map(output.map((item) => [item.fileName, item.type === 'chunk' ? item.code : item.source]));
});

async function open(page, { enabled = true, failOnce = false, denied = false } = {}) {
  const calls = [];
  const report = waitlistReport();
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/admin-api/')) {
      expect(route.request().method()).toBe('GET'); calls.push(url.pathname);
      expect(url.pathname).toMatch(/^\/admin-api\/trials-waitlist(?:\/status)?$/);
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
  await page.goto('http://waitlist.fixture.invalid');
  return calls;
}
async function layout(page) {
  const feature = page.locator('.mima-admin-waitlist');
  const small = await feature.locator('button:visible, select:visible, input:visible').evaluateAll((elements) => elements.flatMap((element) => {
    const box = element.getBoundingClientRect(); return box.width < 44 || box.height < 44 ? [element.getAttribute('aria-label') || element.textContent] : [];
  }));
  expect(small).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('waitlist filters, longest waiting, student jump, CSV, 44px targets and no overflow on each touch layout', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  const calls = await open(page);
  const feature = page.locator('.mima-admin-waitlist');
  await expect(feature.getByRole('status')).toHaveText('3 classes · 3 enrollments');
  await expect(feature.locator('li h4')).toHaveText(['Sample Alpha', 'Sample Trial', 'Sample Bravo']);
  await expect(feature.getByText('-1 (over capacity)', { exact: true })).toBeVisible();
  await layout(page);
  await feature.getByLabel('Day', { exact: true }).selectOption('Monday');
  await feature.getByLabel('Class', { exact: true }).selectOption('fixture-monday');
  await feature.getByLabel('Status', { exact: true }).selectOption('Waitlisted');
  await feature.getByLabel('Ready to offer only', { exact: true }).check();
  await expect(feature.getByRole('status')).toHaveText('1 class · 1 enrollment');
  await feature.getByRole('button', { name: 'Sample Alpha', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Sample Alpha', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Back to list' }).tap();
  await expect(feature.getByLabel('Status', { exact: true })).toHaveValue('Waitlisted');
  await expect(feature.getByLabel('Ready to offer only', { exact: true })).toBeChecked();
  const [download] = await Promise.all([page.waitForEvent('download'), feature.getByRole('button', { name: 'Download CSV' }).tap()]);
  expect(download.suggestedFilename()).toBe('trials-waitlist-2026-11-22.csv');
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain('Sample Alpha'); expect(csv).toContain('52'); expect(csv).toContain('2018-02');
  expect(csv).not.toContain('Sample Bravo'); expect(csv).not.toContain('Sample Trial'); expect(csv).not.toContain('2018-02-03');
  await feature.getByLabel('Status', { exact: true }).selectOption('Trial');
  await expect(feature.getByRole('button', { name: 'Sample Trial', exact: true })).toBeVisible();
  await layout(page);
  expect(calls).toEqual(['/admin-api/trials-waitlist/status', '/admin-api/trials-waitlist']);
  expect(errors).toEqual([]);
});

test('flag off hides the screen and avoids record reads', async ({ page }) => {
  const calls = await open(page, { enabled: false });
  await expect.poll(() => calls.length).toBe(1);
  await expect(page.locator('.mima-admin-waitlist')).toHaveCount(0);
  expect(calls).toEqual(['/admin-api/trials-waitlist/status']);
});

test('a failed report retries, and no matches disables CSV', async ({ page }) => {
  await open(page, { failOnce: true });
  await page.getByRole('button', { name: 'Retry trials and waitlist' }).tap();
  await expect(page.getByRole('status')).toHaveText('3 classes · 3 enrollments');
  await page.getByLabel('Day', { exact: true }).selectOption('Friday');
  await expect(page.getByText('No classes or enrollments match these filters.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download CSV' })).toBeDisabled();
  await layout(page);
});

test('unauthorized sessions return to the host gate without student rows', async ({ page }) => {
  await open(page, { denied: true });
  await expect(page.locator('body')).toHaveAttribute('data-denied', 'true');
  await expect(page.locator('.mima-admin-waitlist li')).toHaveCount(0);
});
