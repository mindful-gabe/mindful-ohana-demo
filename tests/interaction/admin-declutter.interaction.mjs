import { expect, test } from '@playwright/test';
import { build } from 'vite';
import path from 'node:path';

// No registration edits are needed to run this suite. Vite builds a test-only entry in memory.
// Session storage plumbing is isolated; AdminHome, adminMenuGroups, useAdminDeclutter, API client
// and CSS are the real modules. No service calls leave page.route.
let assets;

test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    root: process.cwd(),
    logLevel: 'silent',
    esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
    plugins: [{
      name: 'declutter-fixture-plumbing',
      enforce: 'pre',
      resolveId(source, importer) {
        if (!importer || !source.startsWith('.')) return;
        const resolved = path.resolve(path.dirname(importer), source).replace(/\.(tsx?|jsx?)$/, '');
        if (resolved === path.resolve('src/state/store')) return '\0declutter-store';
      },
      load(id) {
        if (id === '\0declutter-store') {
          return 'export const deviceSession = { peek: () => ({ token: "fixture-device", expiresAt: Date.now() + 60000 }) };';
        }
      },
    }],
    build: {
      write: false,
      minify: false,
      rollupOptions: { input: path.resolve('tests/interaction/admin-declutter.entry.tsx') },
    },
  });
  const output = (Array.isArray(result) ? result : [result]).flatMap((item) => item.output);
  assets = new Map(output.map((item) => [item.fileName, item.type === 'chunk' ? item.code : item.source]));
});

async function open(page, enabled = true) {
  const calls = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/admin-api/')) {
      expect(route.request().method()).toBe('GET');
      calls.push(url.pathname);
      if (url.pathname === '/admin-api/admin-declutter/status') {
        return route.fulfill({ json: { enabled } });
      }
      return route.fulfill({ status: 404, json: { error: 'admin_request_failed' } });
    }
    if (url.pathname === '/') {
      const scripts = [...assets.keys()]
        .filter((name) => name.endsWith('.js'))
        .map((name) => `<script type="module" src="/${name}"></script>`)
        .join('');
      const styles = [...assets.keys()]
        .filter((name) => name.endsWith('.css'))
        .map((name) => `<link rel="stylesheet" href="/${name}">`)
        .join('');
      return route.fulfill({
        contentType: 'text/html',
        body: `<meta name="viewport" content="width=device-width,initial-scale=1">${styles}<div id="app"></div>${scripts}`,
      });
    }
    const file = assets.get(url.pathname.slice(1));
    if (file !== undefined) {
      return route.fulfill({
        contentType: url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript',
        body: file,
      });
    }
    return route.abort();
  });
  await page.goto('http://declutter.fixture.invalid');
  return calls;
}

async function assertTouchTargetsAndNoOverflow(page, container) {
  const small = await container.locator('button:visible, input:visible, summary:visible').evaluateAll((elements) =>
    elements.flatMap((element) => {
      const box = element.getBoundingClientRect();
      return box.width < 44 || box.height < 44
        ? [`${element.tagName}:${(element.textContent || element.getAttribute('aria-label') || '').trim()} (${Math.round(box.width)}x${Math.round(box.height)})`]
        : [];
    }),
  );
  expect(small).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('decluttered home shows <= 5 top-level tiles, 44px targets, no overflow, and navigates groups + search', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const calls = await open(page, true);

  const home = page.locator('.mima-admin-home');
  await expect(home).toBeVisible();

  // First view: max 5 top-level tiles visible (4 primary group tiles + 1 collapsed Setup & health drawer).
  const tiles = home.locator('[data-admin-home-tile]:visible');
  const tileCount = await tiles.count();
  expect(tileCount).toBeLessThanOrEqual(5);
  expect(tileCount).toBe(5);

  // Setup & health starts collapsed by default.
  const setupDetails = home.locator('[data-admin-home-group="setup-health"]');
  expect(await setupDetails.evaluate((el) => el.hasAttribute('open'))).toBe(false);
  await assertTouchTargetsAndNoOverflow(page, home);

  // Tap a primary group tile -> opens focused group view -> pick a destination -> back to menu.
  await home.locator('[data-admin-home-tile="billing"]').tap();
  await expect(home.getByRole('heading', { name: 'Billing', exact: true })).toBeVisible();
  await assertTouchTargetsAndNoOverflow(page, home);

  await home.getByRole('button', { name: /Billing overview/ }).tap();
  await expect(page.getByRole('heading', { name: 'overview', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back to menu' }).tap();
  await expect(home.getByRole('heading', { name: 'Billing', exact: true })).toBeVisible();
  await home.getByRole('button', { name: /All sections/ }).tap();
  await expect(home.locator('[data-admin-home-tile]:visible')).toHaveCount(5);

  // Expand Setup & health and verify its destinations are reachable and meet 44px + no-overflow rules.
  await home.locator('[data-admin-home-tile="setup-health"]').tap();
  await expect(home.getByRole('button', { name: /Data Health/ })).toBeVisible();
  await assertTouchTargetsAndNoOverflow(page, home);

  // Jump search filters across groups cleanly.
  await home.getByLabel('Find a screen').fill('pause');
  await expect(home.getByRole('button', { name: /Pause returns/ })).toBeVisible();
  await assertTouchTargetsAndNoOverflow(page, home);
  await home.getByRole('button', { name: /Pause returns/ }).tap();
  await expect(page.getByRole('heading', { name: 'pause-returns', exact: true })).toBeVisible();

  expect(calls).toEqual(['/admin-api/admin-declutter/status']);
  expect(errors).toEqual([]);
});

test('flag off renders nothing new and only checks status', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const calls = await open(page, false);
  await expect(page.locator('.mima-admin-home')).toHaveCount(0);
  expect(calls).toEqual(['/admin-api/admin-declutter/status']);
  expect(errors).toEqual([]);
});
