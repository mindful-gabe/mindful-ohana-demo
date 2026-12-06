/** @vitest-environment happy-dom */
// v1.14.47 (CALAHR round 2 on TEST v1.14.44): Pay & hours Retry, Office read cache, no "Send mass SMS" dead end, Very old
// fold, edge rate limit, and a page load that asks the network first (service worker).
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../src/api';
import { buildAdminSidebarTree } from '../src/admin/adminSidebarModel';
import * as adminApi from '../src/admin/api';
import { clearAdminResourceCache, prefetchAdminResource, useAdminResource } from '../src/admin/useAdminResource';
import { elevation } from '../src/state/store';
import { reviewerSession } from '../src/state/review';
import { OfficePayroll, resetPayrollCacheForTests } from '../src/ui/PayrollAdmin';
import { setTestTool } from '../src/testTools';

let host: HTMLElement;
const settle = async () => {
  for (let i = 0; i < 12; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
};
const sam = { key: 'sam', label: 'Coach Sam', title: 'Coach', first: 'Sam', head: false };

beforeEach(() => {
  setTestTool('latencyMs', 0);
  host = document.createElement('div');
  document.body.appendChild(host);
  reviewerSession.value = { token: 'demo-reviewer-sam', expiresAt: Date.now() + 600_000, reviewer: sam };
  elevation.value = { token: 'demo-admin', role: 'admin', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
  resetPayrollCacheForTests();
  clearAdminResourceCache();
});
afterEach(() => {
  render(null, host);
  host.remove();
  vi.restoreAllMocks();
  reviewerSession.value = null;
  elevation.value = null;
});

describe('1. Pay & hours: a load error has a visible Retry', () => {
  it('shows the error with Retry, and Retry loads the page', async () => {
    const real = api.getPayrollAdmin.bind(api);
    const spy = vi.spyOn(api, 'getPayrollAdmin').mockRejectedValueOnce(new ApiError(429, 'rate_limited', 'The studio app is busy right now. Wait a moment, then try again.'));
    render(<OfficePayroll />, host);
    await settle();
    expect(host.textContent).toContain('The studio app is busy right now');
    const retry = host.querySelector<HTMLButtonElement>('[data-testid="payroll-retry"]')!;
    expect(retry.textContent).toBe('Retry');
    spy.mockImplementation(real);
    await act(async () => retry.click());
    await settle();
    expect(host.querySelector('[data-testid="office-payroll"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="payroll-retry"]')).toBeNull();
  });
  it('the edge rate limit fits a whole studio on one IP (was 120 / min)', () => {
    const fn = fs.readFileSync('netlify/functions/api.mjs', 'utf8');
    expect(fn).toMatch(/rateLimit: \{ windowLimit: 600, windowSize: 60/);
    expect(fs.readFileSync('netlify/functions/admin-app.ts', 'utf8')).toMatch(/rateLimit: \{ windowLimit: 300, windowSize: 60/);
  });
});

describe('2. Office reads are kept for the session', () => {
  function Probe({ path }: { path: string }) {
    const r = useAdminResource<{ n: number }>(path, { coachToken: 'c1', personalToken: 'p1' }, 0, () => undefined);
    return <p data-testid="probe">{r.data ? `n=${r.data.n}` : 'loading'}</p>;
  }
  it('a prefetched tab opens with its data at once, then reads again behind it', async () => {
    let n = 0;
    const spy = vi.spyOn(adminApi, 'requestAdmin').mockImplementation(async () => ({ n: ++n }) as never);
    await prefetchAdminResource('billing-gaps', { coachToken: 'c1', personalToken: 'p1' });
    expect(spy).toHaveBeenCalledTimes(1);
    render(<Probe path="billing-gaps" />, host);
    expect(host.textContent).toBe('n=1'); // first paint: the cached copy, no skeleton
    await settle();
    expect(host.textContent).toBe('n=2'); // fresh read replaced it
    render(null, host);
    render(<Probe path="billing-gaps" />, host);
    expect(host.textContent).toBe('n=2');
  });
  it('another person never sees the cached copy', async () => {
    vi.spyOn(adminApi, 'requestAdmin').mockResolvedValueOnce({ n: 9 } as never).mockImplementation(async () => new Promise(() => undefined) as never);
    await prefetchAdminResource('billing-gaps', { coachToken: 'c1', personalToken: 'p-other' });
    render(<Probe path="billing-gaps" />, host);
    expect(host.textContent).toBe('loading');
  });
});

describe('3. no "Send mass SMS (Coming soon)" in the sidebar', () => {
  const ids = (nodes: readonly { id: string; children?: readonly unknown[] }[]): string[] =>
    nodes.flatMap((n) => [n.id, ...ids(((n as { children?: { id: string }[] }).children ?? []))]);
  it('hidden unless the placeholder flag asks for it', () => {
    expect(ids(buildAdminSidebarTree({ canViewAdminDoToday: true }) as never)).not.toContain('send-mass-sms');
    expect(ids(buildAdminSidebarTree({ canViewAdminDoToday: true, showMassSmsPlaceholder: true }) as never)).toContain('send-mass-sms');
  });
});

describe('8. a page load asks the network first (new deploy on the first open)', () => {
  const cfg = fs.readFileSync('vite.config.ts', 'utf8');
  it('no precached navigation fallback, and the precache does not answer "/"', () => {
    expect(cfg).toMatch(/navigateFallback: null,/);
    expect(cfg).toMatch(/directoryIndex: '__no_directory_index__'/);
    expect(cfg).toMatch(/request\.mode === 'navigate'/);
    expect(cfg).toMatch(/handler: 'NetworkFirst'/);
    expect(cfg).toMatch(/cacheWillUpdate: async \(\) => null/);
  });
  it('never reloads a page from the worker route (loop-safe)', () => {
    const block = cfg.slice(cfg.indexOf("request.mode === 'navigate'"), cfg.indexOf('devOptions'));
    expect(block).not.toMatch(/\.reload\(|location\.(replace|assign)|location\.href\s*=|\.navigate\(/);
  });
});
