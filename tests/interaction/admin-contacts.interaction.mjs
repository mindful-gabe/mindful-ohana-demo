import { expect, test } from '@playwright/test';
import { build } from 'vite';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { contactsReport } from '../admin-contacts.fixture.ts';

// No registration edits are needed to run this suite. Vite builds a test-only entry in memory.
// Session storage and file download plumbing are isolated; the feature, hook, API client,
// filtering, CSV builder and CSS are the real modules. No service calls leave page.route.
let assets;
test.beforeAll(async () => {
  const result = await build({
    configFile: false, root: process.cwd(), logLevel: 'silent',
    esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
    plugins: [{
      name: 'contacts-fixture-plumbing', enforce: 'pre',
      resolveId(source, importer) {
        if (!importer || !source.startsWith('.')) return;
        const resolved = path.resolve(path.dirname(importer), source).replace(/\.(tsx?|jsx?)$/, '');
        if (resolved === path.resolve('src/state/store')) return '\0contacts-store';
        if (resolved === path.resolve('src/ui/OfficePrint')) return '\0contacts-download';
      },
      load(id) {
        if (id === '\0contacts-store') return 'export const deviceSession = { peek: () => ({ token: "fixture-device", expiresAt: Date.now() + 60000 }) };';
        if (id === '\0contacts-download') return `export function downloadCsv(name, csv) {
          const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
          const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
        }`;
      },
    }],
    build: { write: false, minify: false, rollupOptions: { input: path.resolve('tests/interaction/admin-contacts.entry.tsx') } },
  });
  const output = (Array.isArray(result) ? result : [result]).flatMap((item) => item.output);
  assets = new Map(output.map((item) => [item.fileName, item.type === 'chunk' ? item.code : item.source]));
});

async function open(page, enabled = true, failOnce = false) {
  const calls = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/admin-api/')) {
      expect(route.request().method()).toBe('GET'); calls.push(url.pathname + url.search);
      if (url.pathname.endsWith('/status')) return route.fulfill({ json: { enabled } });
      if (failOnce) { failOnce = false; return route.fulfill({ status: 503, json: { error: 'fixture' } }); }
      return route.fulfill({ json: contactsReport(url.searchParams.get('includeTrials') === '1') });
    }
    if (url.pathname === '/') {
      const scripts = [...assets.keys()].filter((name) => name.endsWith('.js')).map((name) => `<script type="module" src="/${name}"></script>`).join('');
      const styles = [...assets.keys()].filter((name) => name.endsWith('.css')).map((name) => `<link rel="stylesheet" href="/${name}">`).join('');
      return route.fulfill({ contentType: 'text/html', body: `<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="format-detection" content="telephone=no,email=no">${styles}<div id="app"></div>${scripts}` });
    }
    const file = assets.get(url.pathname.slice(1));
    if (file !== undefined) return route.fulfill({ contentType: url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript', body: file });
    return route.abort();
  });
  await page.goto('http://contacts.fixture.invalid');
  return calls;
}

// The shared configuration has larger iPads; this spec deliberately tests the brief's sizes.
test.beforeEach(async ({ page }, info) => {
  const sizes = { 'ipad-landscape': { width: 1024, height: 768 }, 'ipad-portrait': { width: 768, height: 1024 }, iphone: { width: 390, height: 844 } };
  await page.setViewportSize(sizes[info.project.name] ?? sizes['ipad-landscape']);
});

test('contacts browse, filters, student jump, CSV and 44px controls', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await open(page);
  const feature = page.locator('.mima-admin-contacts');
  await expect(feature.getByRole('status')).toHaveText('4 students');
  await expect(feature.locator('.mima-admin-contacts-list > li')).toHaveCount(4);
  await feature.getByLabel('Day', { exact: true }).selectOption('Tuesday');
  await feature.getByLabel('Class', { exact: true }).selectOption('rec' + 't'.repeat(14));
  await feature.getByLabel('Status', { exact: true }).selectOption('Cancelling soon');
  await expect(feature.getByRole('status')).toHaveText('1 student');
  await feature.getByRole('button', { name: 'Sample Bravo', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Sample Bravo', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Back to list' }).tap();
  await expect(feature.getByLabel('Status', { exact: true })).toHaveValue('Cancelling soon');
  await expect(feature.getByLabel('Day', { exact: true })).toHaveValue('Tuesday');
  const [download] = await Promise.all([page.waitForEvent('download'), feature.getByRole('button', { name: 'Download CSV' }).tap()]);
  expect(download.suggestedFilename()).toBe('contacts-2026-11-22.csv');
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain('Sample Bravo'); expect(csv).toContain('555-0101'); expect(csv).not.toContain('Sample Alpha'); expect(csv).toContain('Fixture Coach');
  expect(await feature.locator('a[href^="tel:"], a[href^="sms:"], a[href^="mailto:"]').count()).toBe(0);
  expect(await feature.getByRole('button', { name: /^(send|call|text|email|message)\b/i }).count()).toBe(0);
  await feature.getByLabel('Missing info only', { exact: true }).check();
  const small = await feature.locator('button:visible, select:visible, input:visible').evaluateAll((elements) => elements.flatMap((element) => {
    const box = element.getBoundingClientRect(); return box.width < 44 || box.height < 44 ? [element.tagName] : [];
  }));
  expect(small).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await feature.getByRole('button', { name: 'Find by name in Guardian directory' }).tap();
  await expect(page.getByRole('heading', { name: 'Guardian name search' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to contacts' }).tap();
  await expect(feature.getByLabel('Status', { exact: true })).toHaveValue('Cancelling soon');
  expect(errors).toEqual([]);
});

test('trial contacts are opt-in, with missing-info and empty states', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('status')).toHaveText('4 students');
  await page.getByLabel('Include trials', { exact: true }).check();
  await expect(page.getByRole('status')).toHaveText('5 students');
  await page.getByLabel('Status', { exact: true }).selectOption('Trial');
  await page.getByLabel('Missing info only', { exact: true }).check();
  await expect(page.getByRole('status')).toHaveText('1 student');
  await expect(page.getByText('Guardian with no phone', { exact: true })).toBeVisible();
  await page.getByLabel('Day', { exact: true }).selectOption('Friday');
  await expect(page.getByText('No students match these filters.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Staff', exact: true })).toBeVisible();
});

test('flag off hides the directory and reads only status', async ({ page }) => {
  const calls = await open(page, false);
  // Wait for the status response so the assertion also catches a late mount.
  await expect.poll(() => calls.length).toBe(1);
  await expect(page.locator('.mima-admin-contacts')).toHaveCount(0);
  expect(calls).toEqual(['/admin-api/contacts/status']);
});

test('failed report has a working retry', async ({ page }) => {
  await open(page, true, true);
  await page.getByRole('button', { name: 'Retry contacts directory' }).tap();
  await expect(page.getByRole('status')).toHaveText('4 students');
});
