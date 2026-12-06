/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { APP_VERSION } from '../src/config';
import {
  DISMISS_STORAGE_KEY,
  applyWaitingUpdate,
  compareVersions,
  decideUpdatePrompt,
  fetchPublishedVersion,
  isNewerVersion,
  latestVersionLabel,
  queryWorkerVersion,
  readDismissedPublished,
  writeDismissedPublished,
} from '../src/lib/appUpdate';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(join(root, 'src/styles/app.css'), 'utf8');
const overlays = readFileSync(join(root, 'src/ui/Overlays.tsx'), 'utf8');
const footer = readFileSync(join(root, 'src/ui/Footer.tsx'), 'utf8');
const viteCfg = readFileSync(join(root, 'vite.config.ts'), 'utf8');

afterEach(() => {
  sessionStorage.clear();
});

describe('version compare', () => {
  it('treats 1.4.8 as newer than 1.4.7, and earlier 1.4.x bumps as newer than the one before', () => {
    expect(isNewerVersion('1.4.8', '1.4.7')).toBe(true);
    expect(isNewerVersion('1.14.14', '1.14.9')).toBe(true); // v1.14.14: numeric, not string order
    expect(isNewerVersion('1.14.9', '1.14.14')).toBe(false);
    expect(isNewerVersion('1.4.7', '1.4.8')).toBe(false);
    expect(isNewerVersion('1.4.7', '1.4.6')).toBe(true);
    expect(isNewerVersion('1.4.6', '1.4.7')).toBe(false);
    expect(isNewerVersion('1.4.6', '1.4.5')).toBe(true);
    expect(isNewerVersion('1.4.5', '1.4.6')).toBe(false);
    expect(isNewerVersion('1.4.5', '1.4.4')).toBe(true);
    expect(isNewerVersion('1.4.4', '1.4.5')).toBe(false);
    expect(isNewerVersion('1.4.4', '1.4.3')).toBe(true);
    expect(isNewerVersion('1.4.3', '1.4.4')).toBe(false);
    expect(isNewerVersion('1.4.3', '1.4.2')).toBe(true);
    expect(isNewerVersion('1.4.2', '1.4.3')).toBe(false);
    expect(isNewerVersion('1.4.4', '1.4.4')).toBe(false);
    expect(compareVersions('1.4.4', '1.4.3')).toBe(1);
    expect(compareVersions('1.4.3', '1.4.2')).toBe(1);
    expect(compareVersions('1.4.4', '1.4.4')).toBe(0);
  });

  it('ignores a trailing label when comparing numeric parts', () => {
    expect(isNewerVersion('1.4.4-phase1', '1.4.3-phase1')).toBe(true);
    expect(isNewerVersion('1.4.2-phase1', '1.4.2')).toBe(false);
  });
});

describe('decideUpdatePrompt', () => {
  const running = '1.4.4';

  it('does not show when published and waiting worker match the running version (the v1.4.2 bug)', () => {
    const d = decideUpdatePrompt({
      runningVersion: running,
      publishedVersion: '1.4.4',
      waitingWorkerVersion: '1.4.4',
      dismissedPublishedVersion: null,
    });
    expect(d.show).toBe(false);
    expect(d.reason).toBe('same-or-older');
  });

  it('does not show when a waiting worker exists but its version is unknown and published is the same', () => {
    const d = decideUpdatePrompt({
      runningVersion: running,
      publishedVersion: '1.4.4',
      waitingWorkerVersion: null,
      dismissedPublishedVersion: null,
    });
    expect(d.show).toBe(false);
  });

  it('does not show for an older published or waiting version', () => {
    expect(
      decideUpdatePrompt({
        runningVersion: running,
        publishedVersion: '1.4.2',
        waitingWorkerVersion: '1.4.1',
        dismissedPublishedVersion: null,
      }).show,
    ).toBe(false);
  });

  it('shows when /version.json is genuinely newer', () => {
    const d = decideUpdatePrompt({
      runningVersion: '1.4.3',
      publishedVersion: '1.4.4',
      waitingWorkerVersion: null,
      dismissedPublishedVersion: null,
    });
    expect(d).toEqual({ show: true, reason: 'published-newer', targetVersion: '1.4.4' });
  });

  it('a waiting worker only counts when version.json cannot be read (v1.14.25: never a banner when running == published)', () => {
    const offline = decideUpdatePrompt({ runningVersion: '1.4.3', publishedVersion: null, waitingWorkerVersion: '1.4.4', dismissedPublishedVersion: null });
    expect(offline).toEqual({ show: true, reason: 'waiting-sw-newer', targetVersion: '1.4.4' });
    const same = decideUpdatePrompt({ runningVersion: '1.4.3', publishedVersion: '1.4.3', waitingWorkerVersion: '1.4.4', dismissedPublishedVersion: null });
    expect(same.show).toBe(false);
  });

  it('hides after a dismiss guard for the same published version so a tap cannot loop', () => {
    const d = decideUpdatePrompt({
      runningVersion: '1.4.3',
      publishedVersion: '1.4.4',
      waitingWorkerVersion: '1.4.4',
      dismissedPublishedVersion: '1.4.4',
    });
    expect(d.show).toBe(false);
    expect(d.reason).toBe('dismissed');
  });

  it('shows again later if an even newer version is published after a dismiss', () => {
    const d = decideUpdatePrompt({
      runningVersion: '1.4.3',
      publishedVersion: '1.4.5',
      waitingWorkerVersion: null,
      dismissedPublishedVersion: '1.4.4',
    });
    expect(d.show).toBe(true);
    expect(d.targetVersion).toBe('1.4.5');
  });

  it('after a reload onto the same version as published, the banner stays hidden', () => {
    writeDismissedPublished(sessionStorage, '1.4.4');
    const d = decideUpdatePrompt({
      runningVersion: '1.4.4',
      publishedVersion: '1.4.4',
      waitingWorkerVersion: '1.4.4',
      dismissedPublishedVersion: readDismissedPublished(sessionStorage),
    });
    expect(d.show).toBe(false);
    expect(sessionStorage.getItem(DISMISS_STORAGE_KEY)).toBe('1.4.4');
  });
});

describe('fetchPublishedVersion', () => {
  it('requests /version.json with cache: no-store and reads the version field', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toMatch(/\/version\.json\?t=\d+/);
      expect(init?.cache).toBe('no-store');
      return new Response(JSON.stringify({ version: '1.4.4' }), { status: 200 });
    });
    await expect(fetchPublishedVersion(fetcher as unknown as typeof fetch)).resolves.toBe('1.4.4');
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('returns null on a network or HTTP error', async () => {
    const notFound = vi.fn(async () => new Response('nope', { status: 404 }));
    await expect(fetchPublishedVersion(notFound as unknown as typeof fetch)).resolves.toBeNull();
    const boom = vi.fn(async () => {
      throw new Error('offline');
    });
    await expect(fetchPublishedVersion(boom as unknown as typeof fetch)).resolves.toBeNull();
  });
});

describe('queryWorkerVersion', () => {
  it('returns the version posted back on the message channel', async () => {
    const worker = {
      postMessage: (_message: unknown, transfer?: Transferable[]) => {
        const port = transfer?.[0] as MessagePort;
        port.postMessage({ version: '1.4.4' });
      },
    };
    await expect(queryWorkerVersion(worker, 200)).resolves.toBe('1.4.4');
  });

  it('times out with null if the waiting worker does not answer (e.g. v1.4.2)', async () => {
    const worker = { postMessage: () => {} };
    await expect(queryWorkerVersion(worker, 30)).resolves.toBeNull();
  });
});

describe('applyWaitingUpdate', () => {
  it('posts SKIP_WAITING and reloads once on controllerchange', async () => {
    const posted: unknown[] = [];
    const waiting = { postMessage: (m: unknown) => posted.push(m) };
    const reload = vi.fn();
    let fire: (() => void) | undefined;
    const resultP = applyWaitingUpdate({
      registration: { waiting },
      reload,
      fallbackMs: 200,
      addControllerChangeListener: (handler) => {
        fire = handler;
        return () => {};
      },
      wait: async () => {
        fire?.();
      },
    });
    await expect(resultP).resolves.toBe('reloaded-on-controllerchange');
    expect(posted).toEqual([{ type: 'SKIP_WAITING' }]);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('falls back to a hard reload if the new worker never takes control', async () => {
    const reload = vi.fn();
    const result = await applyWaitingUpdate({
      registration: { waiting: { postMessage: () => {} } },
      reload,
      fallbackMs: 5,
      wait: (ms) => new Promise((r) => setTimeout(r, ms)),
    });
    expect(result).toBe('fallback-reload');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('does not reload twice if controllerchange and the fallback both fire', async () => {
    const reload = vi.fn();
    let fire: (() => void) | undefined;
    await applyWaitingUpdate({
      registration: { waiting: { postMessage: () => {} } },
      reload,
      fallbackMs: 5,
      addControllerChangeListener: (handler) => {
        fire = handler;
        return () => {};
      },
      wait: async (ms) => {
        fire?.();
        await new Promise((r) => setTimeout(r, ms));
        fire?.();
      },
    });
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('update prompt placement and Test tools', () => {
  it('is on the built-in current version with a matching service worker cache id', () => {
    expect(APP_VERSION).toBe('1.14.152');
    expect(viteCfg).toMatch(/cacheId: PRODUCTION \? 'mima-attendance-1\.14\.152-live-1' : 'mima-attendance-1\.14\.152'/);
    expect(viteCfg).toMatch(/const APP_VERSION = '1\.14\.152'/);
    expect(viteCfg).toMatch(/clientsClaim:\s*true/);
    expect(latestVersionLabel('1.14.152')).toBe("You're on the latest (v1.14.152)");
  });

  it('puts the update prompt in the footer TEST MODE row, not over the header', () => {
    expect(footer).toMatch(/footer__start/);
    expect(footer).toMatch(/UpdatePrompt/);
    expect(css).toMatch(/\.footer__start/);
    expect(css).not.toMatch(/\.update-banner\s*\{/);
    // Must not be a fixed overlay at the top of the viewport.
    const block = css.match(/\.update-prompt\s*\{[^}]+\}/);
    expect(block).toBeTruthy();
    expect(block![0]).not.toMatch(/position:\s*fixed/);
    expect(block![0]).not.toMatch(/\btop:/);
  });

  it('adds a Check for updates row in Test tools', () => {
    expect(overlays).toMatch(/Check for updates/);
    expect(overlays).toMatch(/latestVersionLabel/);
    expect(overlays).toMatch(/checkForAppUpdate\(\{\s*ignoreDismiss:\s*true\s*\}\)/);
  });
});

describe('v1.12.8 (t289u): a phone no longer sticks on an old version', () => {
  it('plans: activate a waiting worker; plain reload with no worker in control; otherwise the hard reset (v1.14.25)', async () => {
    const { planUpdate } = await import('../src/lib/appUpdate');
    expect(planUpdate({ hasWaiting: true, controlled: true })).toBe('activate-waiting');
    expect(planUpdate({ hasWaiting: false, controlled: false })).toBe('plain-reload');
    // v1.12.8 kept the banner up here; on LIVE (22 Nov) that was the loop "Updating…" -> the same banner. Now: hard reset.
    expect(planUpdate({ hasWaiting: false, controlled: true })).toBe('hard-reset');
  });
  it('waitForInstalled resolves when the installing worker finishes, or at the timeout', async () => {
    const { waitForInstalled } = await import('../src/lib/appUpdate');
    let h: (() => void) | null = null;
    const w = { state: 'installing', addEventListener: (_t: 'statechange', fn: () => void) => (h = fn), removeEventListener: () => {} };
    let done = false;
    const p = waitForInstalled(w, 10_000).then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    w.state = 'installed';
    h!();
    await p;
    expect(done).toBe(true);
    await waitForInstalled(null);
    await waitForInstalled({ state: 'installing', addEventListener: () => {} }, 5);
  });
  it('applyAppUpdate only writes the dismiss guard when the reload will really load the new version', () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src/state/appUpdate.ts'), 'utf8');
    const apply = src.slice(src.indexOf('export async function applyAppUpdate'));
    expect(apply.indexOf("plan === 'hard-reset'")).toBeGreaterThan(0);
    expect(apply.indexOf("plan === 'hard-reset'")).toBeLessThan(apply.indexOf('writeDismissedPublished(sessionStorage, target)'));
    expect(apply).toMatch(/waitForInstalled\(reg\.installing\)/);
  });
});
