import { existsSync } from 'node:fs';
import { chromium, defineConfig } from '@playwright/test';
import { origin } from './tests/interaction/fixture.mjs';

// Use full Chromium so `playwright install chromium --no-shell` is sufficient.
const chromiumPaths = [chromium.executablePath(), '/usr/bin/chromium', '/opt/pw-browsers/chromium'];
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ??
  chromiumPaths.find((path) => existsSync(path));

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
