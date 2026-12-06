import { expect, test } from '@playwright/test';
import { build } from 'vite';
import path from 'node:path';

// Uses the existing config's iPad landscape, iPad portrait and iPhone projects.
// All assets and API calls are fulfilled locally. No live services are used.
let assets;
test.beforeAll(async () => {
  const result = await build({
    configFile: false, root: process.cwd(), logLevel: 'silent',
    esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
    plugins: [{
      name: 'flags-fixture-session', enforce: 'pre',
      resolveId(source, importer) {
        if (!importer || !source.startsWith('.')) return;
        const resolved = path.resolve(path.dirname(importer), source).replace(/\.(tsx?|jsx?)$/, '');
        if (resolved === path.resolve('src/state/store')) return '\0flags-store';
      },
      load(id) {
        if (id === '\0flags-store') return 'export const deviceSession = { peek: () => ({ token: "fixture-device", expiresAt: Date.now() + 60000 }) };';
      },
    }],
    build: { write: false, minify: false, rollupOptions: { input: path.resolve('tests/interaction/admin-flags-view.entry.tsx') } },
  });
  const output = (Array.isArray(result) ? result : [result]).flatMap((item) => item.output);
  assets = new Map(output.map((item) => [item.fileName, item.type === 'chunk' ? item.code : item.source]));
});

function fixture() {
  const unknown = { enabled: null, source: 'not computed' };
  return { currentSite: 'TEST', flags: [
    { name: 'MIMA_ADMIN_APP', label: 'Admin app', group: 'Admin', TEST: { enabled: true, source: 'set on this site' }, LIVE: unknown },
    { name: 'MIMA_OFFICE', label: 'Admin screens', group: 'Admin screens', TEST: { enabled: false, source: 'old default (MIMA_FLAG_DEFAULTS=0)' }, LIVE: unknown },
    { name: 'MIMA_AUTOCHARGE_ON_YES', label: 'Automatic charge approval', group: 'Billing', TEST: { enabled: false, source: 'kept off by Gabe' }, LIVE: unknown },
  ], notInRegistry: ['MIMA_ADMIN_FLAGS_VIEW', 'MIMA_ADMIN_TRENDS', 'MIMA_PROMOTION_UNDO_LIVE_CONFIRMED'] };
}
async function open(page, { enabled = true, failOnce = false, denied = false } = {}) {
  const calls = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/admin-api/')) {
      expect(route.request().method()).toBe('GET'); calls.push(url.pathname);
      expect(['feature-flags', 'feature-flags/status'].map((p) => `/admin-api/${p}`)).toContain(url.pathname);
      if (denied) return route.fulfill({ status: 403, json: { error: 'admin_request_failed' } });
      if (url.pathname.endsWith('/status')) return route.fulfill({ json: { enabled } });
      if (failOnce) { failOnce = false; return route.fulfill({ status: 503, json: { error: 'fixture' } }); }
      return route.fulfill({ json: fixture() });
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
  await page.goto('http://flags.fixture.invalid');
  return calls;
}
async function layout(page) {
  const feature = page.locator('.mima-admin-flags-view');
  expect(await feature.locator('button:visible, select:visible, input:visible').evaluateAll((elements) => elements.flatMap((element) => {
    const box = element.getBoundingClientRect();
    return box.width < 44 || box.height < 44 ? [element.getAttribute('aria-label') || element.textContent] : [];
  }))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('grouped flags, sources, search, filters, refresh and 44px touch targets', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  const calls = await open(page);
  const feature = page.locator('.mima-admin-flags-view');
  await expect(feature.getByRole('status')).toHaveText('3 of 3 flags shown.');
  await expect(feature.getByRole('heading', { name: 'Admin', exact: true })).toBeVisible();
  await expect(feature.getByText('set on this site', { exact: true })).toBeVisible();
  await expect(feature.getByText('MIMA_ADMIN_TRENDS', { exact: true })).toBeVisible();
  await layout(page);
  await feature.getByLabel('Show', { exact: true }).selectOption('on');
  await expect(feature.getByRole('status')).toHaveText('1 of 3 flags shown.');
  await feature.getByLabel('Show', { exact: true }).selectOption('off');
  await expect(feature.getByRole('status')).toHaveText('2 of 3 flags shown.');
  await feature.getByLabel('Find a flag by name', { exact: true }).fill('mima_office');
  await expect(feature.getByRole('status')).toHaveText('1 of 3 flags shown.');
  await feature.getByRole('button', { name: 'Refresh', exact: true }).tap();
  await expect.poll(() => calls.length).toBe(3);
  await page.waitForTimeout(500);
  expect(calls).toEqual(['/admin-api/feature-flags/status', '/admin-api/feature-flags', '/admin-api/feature-flags']);
  await expect(feature.getByLabel('Show', { exact: true })).toHaveValue('off');
  await expect(feature.getByRole('status')).toHaveText('1 of 3 flags shown.');
  await feature.getByLabel('Find a flag by name', { exact: true }).fill('');
  await feature.getByLabel('Show', { exact: true }).selectOption('different');
  await expect(feature.getByText('No flags match these filters.', { exact: true })).toBeVisible();
  await feature.getByLabel('Show', { exact: true }).selectOption('all');
  await expect(feature.getByRole('status')).toHaveText('3 of 3 flags shown.');
  await layout(page);
  await expect(feature.locator('input[type="checkbox"], [role="switch"], a')).toHaveCount(0);
  expect(errors).toEqual([]);
});
test('flag off hides the feature and makes only a status read', async ({ page }) => {
  const calls = await open(page, { enabled: false });
  await expect.poll(() => calls.length).toBe(1);
  await expect(page.locator('.mima-admin-flags-view')).toHaveCount(0);
  expect(calls).toEqual(['/admin-api/feature-flags/status']);
});
test('failed read retries and denied session returns to the host gate', async ({ page }) => {
  await open(page, { failOnce: true });
  await page.getByRole('button', { name: 'Retry feature flags' }).tap();
  await expect(page.getByRole('status')).toHaveText('3 of 3 flags shown.');
  await layout(page);
});
test('denied status exposes no flags', async ({ page }) => {
  const calls = await open(page, { denied: true });
  await expect(page.locator('body')).toHaveAttribute('data-denied', 'true');
  await expect(page.locator('.mima-admin-flags-view-list')).toHaveCount(0);
  expect(calls).toEqual(['/admin-api/feature-flags/status']);
});
