// v1.14.25 (Gabe 22 Nov 10:01 AM, LIVE): desktop Chrome (and likely the iPad) looped "New version (v1.14.23) — tap to update"
// -> "Updating…" -> the same banner, on an old cached bundle. Every update path now lands on the published version:
//   - the stuck case (an older worker in control, nothing newer waiting) does a HARD RESET: unregister every worker, delete
//     every Cache Storage cache, reload from the network with a cache-busting query;
//   - a waiting worker that never takes control within 4 s also ends in the hard reset;
//   - a NEW service worker reloads pages left on an older build (their own update code may be broken);
//   - never a banner when the running version equals the published one.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { applyWaitingUpdate, decideUpdatePrompt, HARD_RESET_KEY, hardReset, planUpdate, readHardResets, settleHardResets } from '../src/lib/appUpdate';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe('never a banner when running == published', () => {
  it('equal versions: no banner, whatever a waiting worker says', () => {
    for (const waiting of [null, '1.14.23', '1.14.99']) {
      expect(decideUpdatePrompt({ runningVersion: '1.14.23', publishedVersion: '1.14.23', waitingWorkerVersion: waiting, dismissedPublishedVersion: null }).show).toBe(false);
    }
    expect(decideUpdatePrompt({ runningVersion: '1.14.16', publishedVersion: '1.14.23', waitingWorkerVersion: null, dismissedPublishedVersion: null })).toMatchObject({ show: true, targetVersion: '1.14.23' });
  });
});

describe('the hard reset', () => {
  it('unregisters every worker, deletes every cache, and reopens the page with a cache-busting query', async () => {
    const unregister = vi.fn(async () => true);
    const deleted: string[] = [];
    const nav = vi.fn();
    const storage = mem();
    const r = await hardReset({
      target: '1.14.25', storage, getRegistrations: async () => [{ unregister }, { unregister }],
      cacheKeys: async () => ['mima-attendance-1.14.16-live-1-precache-v2-https://x/', 'workbox-precache-v2-https://x/'],
      deleteCache: async (k) => (deleted.push(k), true), navigate: nav, path: '/', now: 1700000000000,
    });
    expect(r).toEqual({ unregistered: 2, cachesDeleted: 2, url: '/?v=1.14.25&t=1700000000000' });
    expect(deleted).toHaveLength(2);
    expect(nav).toHaveBeenCalledWith('/?v=1.14.25&t=1700000000000');
    expect(readHardResets(storage, '1.14.25')).toBe(1);
    expect(readHardResets(storage, '1.14.26')).toBe(0);
  });
  it('still navigates when there is no service worker or Cache Storage at all', async () => {
    const nav = vi.fn();
    await hardReset({ target: '1.14.25', storage: mem(), navigate: nav, now: 1 });
    expect(nav).toHaveBeenCalledWith('/?v=1.14.25&t=1');
  });
  it('after the reload: on the target = record cleared; still behind = kept (the automatic path stops after 2)', () => {
    const s = mem();
    s.setItem(HARD_RESET_KEY, JSON.stringify({ target: '1.14.25', tries: 1 }));
    expect(settleHardResets(s, '1.14.24')).toBe('behind');
    expect(settleHardResets(s, '1.14.25')).toBe('done');
    expect(s.getItem(HARD_RESET_KEY)).toBeNull();
  });
  it('the stuck case (older worker in control, nothing newer waiting) plans the hard reset; the app wires it, taps always allowed', () => {
    expect(planUpdate({ hasWaiting: false, controlled: true, activeVersion: '1.14.16', target: '1.14.23' })).toBe('hard-reset');
    const src = readFileSync('src/state/appUpdate.ts', 'utf8');
    expect(src).toMatch(/if \(plan === 'hard-reset'\) \{\s*await hardResetTo\(target, manual\);/);
    expect(src).toMatch(/fallback: \(\) => void hardResetTo\(target, manual\)/);
    expect(src).toMatch(/if \(!manual && readHardResets\(sessionStorage, target\) >= MAX_AUTO_HARD_RESETS\)/);
  });
  it('a waiting worker that never takes control: the fallback (hard reset) runs instead of re-serving the old page', async () => {
    const fallback = vi.fn();
    const reload = vi.fn();
    const out = await applyWaitingUpdate({ registration: { waiting: { postMessage: () => {} } }, reload, fallback, wait: async () => {}, addControllerChangeListener: () => () => {} });
    expect(out).toBe('fallback-reload');
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('the new service worker rescues pages left on an older build (scripts/append-sw-version.mjs)', () => {
  const dir = 'test-results/sw-rescue';
  const build = () => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'sw.js'), 'e.setCacheNameDetails({prefix:"mima-attendance-1.14.25-live-1"});\n');
    writeFileSync(join(dir, 'version.json'), '{"version":"1.14.25"}');
    execFileSync(process.execPath, ['scripts/append-sw-version.mjs', dir], { stdio: 'ignore' });
    return readFileSync(join(dir, 'sw.js'), 'utf8');
  };
  /** Runs the built sw.js in a fake worker scope: install (with/without an older active worker), then activate. */
  async function run(src: string, { hadOlder }: { hadOlder: boolean }) {
    const handlers: Record<string, ((e: unknown) => void)[]> = {};
    const navigated: string[] = [];
    const page = (url: string, answers: boolean) => ({
      url,
      postMessage: (_m: unknown, ports: MessagePort[]) => { if (answers) ports[0].postMessage({ version: '1.14.25' }); },
      navigate: async (u: string) => { navigated.push(u); },
    });
    const pages = [page('https://x/old-page', false), page('https://x/new-page', true)];
    const self = {
      registration: { active: hadOlder ? {} : null },
      clients: { claim: async () => {}, matchAll: async () => pages },
      skipWaiting: () => {},
      addEventListener: (t: string, h: (e: unknown) => void) => (handlers[t] ||= []).push(h),
    };
    const caches = { keys: async () => [], delete: async () => true };
    runInNewContext(src, { e: { setCacheNameDetails: () => {} }, self, caches, MessageChannel, setTimeout, Promise, console });
    for (const h of handlers.install || []) h({ waitUntil: () => {} });
    const waits: Promise<unknown>[] = [];
    for (const h of handlers.activate || []) h({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    return navigated;
  }
  it('an update: the page that does not answer (old build) is reloaded; the page that answers is left alone', async () => {
    const navigated = await run(build(), { hadOlder: true });
    expect(navigated).toEqual(['https://x/old-page']);
  }, 10_000);
  it('a first install (no older worker) reloads nothing', async () => {
    expect(await run(build(), { hadOlder: false })).toEqual([]);
  }, 10_000);
  it('the built sw.js still skips waiting at install and deletes older builds\' caches', () => {
    const src = build();
    expect(src).toContain("self.addEventListener('install', () => { self.skipWaiting(); [1500, 4000, 9000, 20000].forEach((ms) => setTimeout(() => { self.skipWaiting(); }, ms)); });");
    expect(src).toContain('k.indexOf("mima-attendance-1.14.25-live-1-") !== 0');
    expect(src).toContain("page.postMessage({ type: 'MIMA_SW_ACTIVATED', version: \"1.14.25\" }");
  });
  it('the app answers the worker and checks for the newer version', () => {
    const src = readFileSync('src/state/appUpdate.ts', 'utf8');
    expect(src).toMatch(/data\?\.type !== 'MIMA_SW_ACTIVATED'/);
    expect(src).toMatch(/event\.ports\?\.\[0\]\?\.postMessage\(\{ version: APP_VERSION \}\)/);
  });
});

describe('the footer "Tap to update" pill never covers the version (Gabe: "v1.14.1" was cut off)', () => {
  const css = readFileSync('src/styles/v11419.css', 'utf8');
  it('the badge, the FULL version text and then the pill: nothing in that group shrinks; the pill keeps a gap', () => {
    expect(css).toMatch(/\.footer__env \{ flex: none; \}/);
    expect(css).toMatch(/\.footer__env \.footer__version \{ flex: none; white-space: nowrap; overflow: visible; \}/);
    expect(css).toMatch(/\.footer__env \.update-prompt--footer \{ flex: none; margin-left: 10px;/);
  });
  it('on a phone the pill says "Update" and Left-behind becomes its icon, so the row fits (measured at 390 wide)', () => {
    expect(css).toMatch(/@media \(max-width: 600px\) \{[^}]*\.footer \.update-prompt__long \{ display: none; \}/);
    const ui = readFileSync('src/ui/UpdateBanner.tsx', 'utf8');
    expect(ui).toMatch(/<span class="update-prompt__long">\{label\}<\/span>\s*<span class="update-prompt__short">Update<\/span>/);
  });
  it('the pill is rendered AFTER the version text in the footer', () => {
    const f = readFileSync('src/ui/Footer.tsx', 'utf8');
    expect(f.indexOf('<span class="footer__version">')).toBeLessThan(f.indexOf('<UpdatePrompt variant="footer" />'));
  });
});
