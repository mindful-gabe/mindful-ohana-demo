import { existsSync } from 'node:fs';
import { chromium, defineConfig } from '@playwright/test';
import { origin } from './tests/interaction/fixture.mjs';

// When the Playwright-bundled browser for this version isn't downloaded, use one that is: the system Chromium, or the
// pre-installed /opt/pw-browsers/chromium in cloud sessions (without this every test fails with "Executable doesn't exist").
const fallbacks = ['/usr/bin/chromium', '/opt/pw-browsers/chromium'];
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ??
  (existsSync(chromium.executablePath()) ? undefined : fallbacks.find((p) => existsSync(p)));

export default defineConfig({
  testDir: './tests/interaction',
  testMatch: '**/*.interaction.mjs',
  // The harness is shared and keeps mock attendance in memory between tests.
  workers: 1,
  retries: 0,
  timeout: 40_000,
  expect: { timeout: 7500 },
  outputDir: 'test-results/interaction/artifacts',
  preserveOutput: 'always',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'test-results/interaction/html', open: 'never' }],
  ],
  use: {
    baseURL: origin,
    actionTimeout: 7500,
    browserName: 'chromium',
    launchOptions: { executablePath },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
    serviceWorkers: 'block',
    timezoneId: 'Pacific/Honolulu',
  },
  projects: [
    ['ipad-landscape', 1180, 820],
    ['ipad-portrait', 820, 1180],
    ['iphone', 390, 844],
  ].map(([name, width, height]) => {
    const size = { width, height };
    return { name, use: { viewport: size, screen: size } };
  }),
  webServer: {
    command: 'npm run build:netlify && npm run harness',
    url: origin,
    reuseExistingServer: false,
    timeout: 120_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
