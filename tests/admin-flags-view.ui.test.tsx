/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { FeatureFlagsView } from '../src/admin/FeatureFlagsView';
import { AdminRequestError, requestAdmin } from '../src/admin/api';
import { filterFeatureFlags, type FeatureFlagsReport } from '../src/admin/featureFlagsViewTypes';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(), AdminRequestError: class extends Error { constructor(readonly status: number) { super('Request failed'); } },
}));
const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };
const onUnauthorized = vi.fn();
const unknown = { enabled: null, source: 'not computed' } as const;
function fixture(): FeatureFlagsReport {
  return { currentSite: 'TEST', flags: [
    { name: 'MIMA_ADMIN_APP', label: 'Admin app', group: 'Admin', TEST: { enabled: true, source: 'set on this site' }, LIVE: unknown },
    { name: 'MIMA_OFFICE', label: 'Admin screens', group: 'Admin screens', TEST: { enabled: false, source: 'old default (MIMA_FLAG_DEFAULTS=0)' }, LIVE: unknown },
    { name: 'MIMA_AUTOCHARGE_ON_YES', label: 'Automatic charge approval', group: 'Billing', TEST: { enabled: false, source: 'kept off by Gabe' }, LIVE: unknown },
  ], notInRegistry: ['MIMA_ADMIN_FLAGS_VIEW', 'MIMA_ADMIN_TRENDS', 'MIMA_PAYROLL_SCRIPT_SECRET'] };
}
let root: HTMLDivElement;
function show(activeSession = session) { act(() => render(<FeatureFlagsView session={activeSession} onUnauthorized={onUnauthorized} />, root)); }
async function loaded() { await vi.waitFor(() => expect(root.querySelectorAll('.mima-admin-flags-view-list > li')).toHaveLength(3)); }
function filter(value: string) {
  const select = root.querySelector<HTMLSelectElement>('select[aria-label="Show"]')!;
  act(() => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); });
}
function search(value: string) {
  const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); });
}
function refresh() { act(() => root.querySelector<HTMLButtonElement>('button')!.click()); }
beforeEach(() => {
    clearAdminResourceCache(); // v1.14.47: Office reads are cached for the session
  root = document.createElement('div'); document.body.append(root); vi.clearAllMocks();
  vi.mocked(requestAdmin).mockImplementation(async (path) => path === 'feature-flags/status' ? { enabled: true } : fixture());
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe('Feature flags view', () => {
  it.each([
    [0, '0 of 0 flags shown.', '0 of 0 flags shown.'],
    [1, '1 of 1 flag shown.', '0 of 1 flag shown.'],
    [2, '2 of 2 flags shown.', '0 of 2 flags shown.'],
  ] as const)('uses the total flag count for grammar with %i flags', async (count, all, filtered) => {
    const data = fixture();
    data.flags = data.flags.slice(0, count);
    vi.mocked(requestAdmin).mockImplementation(async (path) => path.endsWith('/status') ? { enabled: true } : data);
    show();
    await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe(all));
    search('no_such_flag');
    expect(root.querySelector('[role="status"]')?.textContent).toBe(filtered);
  });
  it('groups flags, puts labels first, displays sources and missing names, and only reads', async () => {
    show(); await loaded();
    expect([...root.querySelectorAll('.mima-admin-flags-view-list h4')].map((item) => item.textContent))
      .toEqual(['Admin app', 'Admin screens', 'Automatic charge approval']);
    const first = root.querySelector('.mima-admin-flags-view-list li')!;
    expect(first.firstElementChild?.tagName).toBe('H4');
    expect(first.textContent).toContain('MIMA_ADMIN_APP');
    expect(first.textContent).toContain('set on this site');
    expect(first.textContent).toContain('Not computed');
    expect(root.querySelector('[aria-labelledby="admin-flags-unregistered-heading"]')!.textContent).toContain('MIMA_ADMIN_TRENDS');
    expect(root.querySelector('input[type="checkbox"], [role="switch"], a')).toBeNull();
    expect([...root.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Refresh']);
    expect(vi.mocked(requestAdmin).mock.calls.map(([path]) => path)).toEqual(['feature-flags/status', 'feature-flags']);
  });
  it('filters current-site ON/OFF and excludes unknown comparisons from differences', async () => {
    show(); await loaded(); filter('on');
    expect(root.querySelectorAll('.mima-admin-flags-view-list li')).toHaveLength(1);
    expect(root.querySelector('[role="status"]')!.textContent).toBe('1 of 3 flags shown.');
    filter('off'); expect(root.querySelectorAll('.mima-admin-flags-view-list li')).toHaveLength(2);
    filter('different'); expect(root.querySelectorAll('.mima-admin-flags-view-list li')).toHaveLength(0);
    expect(root.textContent).toContain('No flags match these filters.');
    // Unregistered names never receive invented states and remain visible under state filters.
    expect(root.querySelectorAll('.mima-admin-flags-view-unregistered li')).toHaveLength(3);
  });
  it('searches names case-insensitively in both lists, with empty states', async () => {
    show(); await loaded(); search('  mima_admin_  ');
    expect(root.querySelectorAll('.mima-admin-flags-view-list li')).toHaveLength(1);
    expect(root.querySelectorAll('.mima-admin-flags-view-unregistered li')).toHaveLength(2);
    search('no_such_flag');
    expect(root.textContent).toContain('No flags match these filters.');
    expect(root.textContent).toContain('No unregistered names match this search.');
  });
  it('supports honest known differences and uses LIVE for On/Off on a LIVE report', () => {
    const data = fixture();
    data.flags[0].LIVE = { enabled: false, source: 'set on this site' };
    expect(filterFeatureFlags(data, 'different', '')).toEqual([data.flags[0]]);
    data.currentSite = 'LIVE';
    expect(filterFeatureFlags(data, 'off', '')).toEqual([data.flags[0]]);
    expect(filterFeatureFlags(data, 'on', '')).toEqual([]);
  });
  it('refreshes the report once while retaining filter and search choices', async () => {
    show(); await loaded(); filter('off'); search('MIMA_OFFICE'); refresh();
    await vi.waitFor(() => expect(requestAdmin).toHaveBeenCalledTimes(3));
    await vi.waitFor(() => expect(root.querySelectorAll('.mima-admin-flags-view-list li')).toHaveLength(1));
    expect(root.querySelector<HTMLSelectElement>('select')!.value).toBe('off');
    expect(root.querySelector<HTMLInputElement>('input')!.value).toBe('MIMA_OFFICE');
  });
  it('makes no data read when disabled', async () => {
    vi.mocked(requestAdmin).mockResolvedValue({ enabled: false }); show();
    await vi.waitFor(() => expect(root.textContent).toBe(''));
    expect(vi.mocked(requestAdmin).mock.calls.map(([path]) => path)).toEqual(['feature-flags/status']);
  });
  it.each(['status', 'report'])('retries a failed %s read', async (stage) => {
    vi.mocked(requestAdmin).mockImplementationOnce(stage === 'status'
      ? async () => { throw new AdminRequestError(503); } : async () => ({ enabled: true }));
    if (stage === 'report') vi.mocked(requestAdmin).mockRejectedValueOnce(new AdminRequestError(503));
    show();
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Retry feature flags"]')).not.toBeNull());
    act(() => root.querySelector<HTMLButtonElement>('[aria-label="Retry feature flags"]')!.click());
    await loaded(); expect(onUnauthorized).not.toHaveBeenCalled();
  });
  it.each([401, 403])('returns status %s to the existing Admin gate without showing data', async (status) => {
    vi.mocked(requestAdmin).mockRejectedValueOnce(new AdminRequestError(status)); show();
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
    expect(root.querySelector('.mima-admin-flags-view-list')).toBeNull();
  });
  it('drops old data when the session changes or a refresh discovers the flag is now off', async () => {
    show(); await loaded();
    vi.mocked(requestAdmin).mockResolvedValue({ enabled: false });
    show({ coachToken: 'fixture-other', personalToken: 'fixture-other' });
    expect(root.querySelector('.mima-admin-flags-view-list')).toBeNull();
    await vi.waitFor(() => expect(root.textContent).toBe(''));
  });
});
