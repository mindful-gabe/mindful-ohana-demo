import { expect, test } from '@playwright/test';
import { build } from 'vite';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { trendReport } from '../admin-trends.fixture.ts';

// No registration edits are needed to run this suite. Vite builds a test-only entry in memory.
// Session storage and file download plumbing are isolated; the feature, hook, API client,
// filtering, CSV builder and CSS are the real modules. No service calls leave page.route.
let assets;
test.beforeAll(async () => {
  const result = await build({
    configFile: false, root: process.cwd(), logLevel: 'silent',
    esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
    plugins: [{
      name: 'trends-fixture-plumbing', enforce: 'pre',
      resolveId(source, importer) {
        if (!importer || !source.startsWith('.')) return;
        const resolved = path.resolve(path.dirname(importer), source).replace(/\.(tsx?|jsx?)$/, '');
        if (resolved === path.resolve('src/state/store')) return '\0trends-store';
        if (resolved === path.resolve('src/ui/OfficePrint')) return '\0trends-download';
      },
      load(id) {
        if (id === '\0trends-store') return 'export const deviceSession = { peek: () => ({ token: "fixture-device", expiresAt: Date.now() + 60000 }) };';
        if (id === '\0trends-download') return `export function downloadCsv(name, csv) {
          const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
          const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
        }`;
      },
    }],
    build: { write: false, minify: false, rollupOptions: { input: path.resolve('tests/interaction/admin-trends.entry.tsx') } },
  });
  const output = (Array.isArray(result) ? result : [result]).flatMap((item) => item.output);
  assets = new Map(output.map((item) => [item.fileName, item.type === 'chunk' ? item.code : item.source]));
});

async function open(page, enabled = true, failOnce = false) {
  const calls = [];
  const report = trendReport();
  report.enrollments.push({ ...report.enrollments[0], enrollmentId: 'fixture-second', studentId: 'fixture-second',
    studentName: 'Another Learner', classId: 'fixture-tuesday', className: 'Tuesday class', day: 'Tuesday', drop: 10 });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/admin-api/')) {
      expect(route.request().method()).toBe('GET'); calls.push(url.pathname);
      if (url.pathname.endsWith('/status')) return route.fulfill({ json: { enabled } });
      if (failOnce) { failOnce = false; return route.fulfill({ status: 503, json: { error: 'fixture' } }); }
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
  await page.goto('http://trends.fixture.invalid');
  return calls;
}

test('trends filters, student jump, CSV and 44px targets on each touch layout', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const calls = await open(page);
  const feature = page.locator('.mima-admin-trends');
  await expect(feature.getByRole('status')).toHaveText('2 enrollments');
  await feature.getByLabel('Class', { exact: true }).selectOption('rec' + 'c'.repeat(14));
  await feature.getByLabel('Day', { exact: true }).selectOption('Monday');
  await feature.getByLabel('Minimum drop').selectOption('50');
  await expect(feature.getByRole('status')).toHaveText('1 enrollment');
  await feature.getByRole('button', { name: 'Sample Learner', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Sample Learner', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Back to list' }).tap();
  await expect(feature.getByLabel('Minimum drop')).toHaveValue('50');
  const [download] = await Promise.all([page.waitForEvent('download'), feature.getByRole('button', { name: 'Download CSV' }).tap()]);
  expect(download.suggestedFilename()).toBe('attendance-trends-2026-11-22.csv');
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain('Sample Learner'); expect(csv).toContain('75'); expect(csv).not.toContain('Another Learner');
  await feature.getByLabel('View', { exact: true }).selectOption('students');
  await expect(feature.getByText(/Classes with falling rates:/)).toContainText('75 points');
  const small = await feature.locator('button:visible, select:visible').evaluateAll((elements) => elements.flatMap((element) => {
    const box = element.getBoundingClientRect(); return box.width < 44 || box.height < 44 ? [element.textContent] : [];
  }));
  expect(small).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(calls.every((call) => call.startsWith('/admin-api/attendance-trends'))).toBe(true);
  expect(errors).toEqual([]);
});

test('flag off hides the screen and avoids attendance reads', async ({ page }) => {
  const calls = await open(page, false);
  await expect(page.locator('.mima-admin-trends')).toHaveCount(0);
  expect(calls).toEqual(['/admin-api/attendance-trends/status']);
});

test('a failed report offers a working retry and filters have an empty state', async ({ page }) => {
  await open(page, true, true);
  await page.getByRole('button', { name: 'Retry attendance trends' }).tap();
  await expect(page.getByRole('status')).toHaveText('2 enrollments');
  await page.getByLabel('Day', { exact: true }).selectOption('Friday');
  await expect(page.getByText('No students match these filters.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download CSV' })).toBeDisabled();
});
