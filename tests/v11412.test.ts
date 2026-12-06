// v1.14.12 (Gabe: iPhone Safari stuck on v1.8.6; pull-to-refresh did not update it).
// The new build should activate on refresh and clear old caches without reloading the running page.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { planUpdate } from '../src/lib/appUpdate';
// @ts-expect-error plain .mjs server module
import { headersFile, NO_CACHE } from '../server/siteHeaders.mjs';

const read = (p: string) => fs.readFileSync(p, 'utf8');

describe('v1.14.12 new service workers activate by themselves', () => {
  it('workbox: skipWaiting + clientsClaim + cleanupOutdatedCaches', () => {
    const cfg = read('vite.config.ts');
    expect(cfg).toMatch(/skipWaiting: true,/);
    expect(cfg).toMatch(/clientsClaim: true,/);
    expect(cfg).toMatch(/cleanupOutdatedCaches: true,/);
  });
  it('the built sw.js gets a top-level install -> skipWaiting and an activate step that deletes OTHER builds\' caches', () => {
    fs.mkdirSync('test-results', { recursive: true });
    const dir = fs.mkdtempSync('test-results/sw-');
    fs.mkdirSync(path.join(dir, 'out'));
    fs.writeFileSync(path.join(dir, 'out', 'sw.js'), 'define(["./workbox-x"],function(e){"use strict";e.setCacheNameDetails({prefix:"mima-attendance-9.9.9-live-1"}),self.skipWaiting(),e.clientsClaim()});\n');
    fs.writeFileSync(path.join(dir, 'out', 'version.json'), '{"version":"9.9.9"}\n');
    // the script resolves outDir from the repo root: give it a path relative to the root
    const rel = path.relative(process.cwd(), path.join(dir, 'out'));
    execFileSync('node', ['scripts/append-sw-version.mjs', rel], { stdio: 'ignore' });
    const sw = read(path.join(dir, 'out', 'sw.js'));
    expect(sw).toMatch(/self\.addEventListener\('install', \(\) => \{ self\.skipWaiting\(\); \[1500, 4000, 9000, 20000\]\.forEach/); // v1.14.25: plus retries after install
    expect(sw).toMatch(/k\.indexOf\("mima-attendance-9\.9\.9-live-1-"\) !== 0/);
    expect(sw).toMatch(/port\.postMessage\(\{ version: "9\.9\.9" \}\)/);
    // run twice: nothing is appended twice
    execFileSync('node', ['scripts/append-sw-version.mjs', rel], { stdio: 'ignore' });
    expect(read(path.join(dir, 'out', 'sw.js')).match(/mima-old-cache-cleanup/g)).toHaveLength(1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('v1.14.12 never served stale', () => {
  it('"/" is no-cache too (a home-screen launch or a refresh of the bare URL asks for "/")', () => {
    expect(NO_CACHE).toEqual(expect.arrayContaining(['/', '/index.html', '/sw.js', '/version.json', '/manifest.webmanifest', '/registerSW.js']));
    expect(headersFile()).toMatch(/\n\/\n {2}Cache-Control: no-cache\n/);
    expect(headersFile()).toMatch(/\n\/sw\.js\n {2}Cache-Control: no-cache\n/);
  });
});

describe('v1.14.12 the update button with a worker that already activated', () => {
  it('reloads onto an active worker that already serves the newer build; otherwise the hard reset (v1.14.25)', () => {
    expect(planUpdate({ hasWaiting: false, controlled: true, activeVersion: '1.14.12', target: '1.14.12' })).toBe('plain-reload');
    expect(planUpdate({ hasWaiting: false, controlled: true, activeVersion: '1.14.13', target: '1.14.12' })).toBe('plain-reload');
    expect(planUpdate({ hasWaiting: false, controlled: true, activeVersion: '1.14.11', target: '1.14.12' })).toBe('hard-reset'); // v1.14.25: was keep-waiting (the LIVE loop)
    expect(planUpdate({ hasWaiting: false, controlled: true, activeVersion: null, target: '1.14.12' })).toBe('hard-reset');
    expect(planUpdate({ hasWaiting: true, controlled: true, activeVersion: '1.14.12', target: '1.14.12' })).toBe('activate-waiting');
    expect(planUpdate({ hasWaiting: false, controlled: false })).toBe('plain-reload');
  });
});
