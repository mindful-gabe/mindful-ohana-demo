/** @vitest-environment happy-dom */
// v1.14.27 (Gabe 22 Nov 2026, item 3): a "Back to Attendance" button in the Admin header, and the browser Back button stays
// inside the app without signing anyone out (Gabe was logged out by browser Back). Mocked Admin reads; no server.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminApp from '../src/admin/AdminApp';
import { requestAdmin } from '../src/admin/api';
import { handleBack, onBack, resetBackNav, startBackNav } from '../src/platform/backNav';
import { reviewerSession } from '../src/state/review';
import { deviceSession, elevation } from '../src/state/store';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error { constructor(readonly status: number) { super(); } },
}));
const adminRequest = vi.mocked(requestAdmin);
const dialog = () => document.body.querySelector<HTMLElement>('.mima-admin-overlay');
/** A real browser Back: the guard entry pops (history.back) and popstate fires. */
async function browserBack() {
  await act(async () => {
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  });
}

describe('v1.14.27 backNav: Back runs the newest screen\'s handler and never leaves the app', () => {
  afterEach(() => resetBackNav());
  it('arms one guard entry; Back runs the newest handler, then the root handler; the guard comes back each time', async () => {
    const root = vi.fn();
    startBackNav(root);
    expect((history.state as { mimaBackGuard?: boolean })?.mimaBackGuard).toBe(true);
    const a = vi.fn();
    const b = vi.fn();
    const offA = onBack(a);
    const offB = onBack(b);
    await browserBack();
    expect(b).toHaveBeenCalledTimes(1);
    expect(a).not.toHaveBeenCalled();
    offB();
    await browserBack();
    expect(a).toHaveBeenCalledTimes(1);
    offA();
    await browserBack();
    expect(root).toHaveBeenCalledTimes(1);
    expect((history.state as { mimaBackGuard?: boolean })?.mimaBackGuard).toBe(true);
  });
  it('a handler can pass Back on to an older one by returning false', () => {
    const older = vi.fn();
    onBack(older);
    onBack(() => false);
    handleBack();
    expect(older).toHaveBeenCalledTimes(1);
  });
});

describe('v1.14.27 Admin: Back to Attendance + browser Back', () => {
  let host: HTMLDivElement;
  beforeEach(() => {
    startBackNav(() => {});
    host = document.createElement('div');
    document.body.appendChild(host);
    const expiresAt = Date.now() + 60_000;
    deviceSession.value = { role: 'device', token: 'device-session', expiresAt } as never;
    elevation.value = { role: 'coach', token: 'coach-session', expiresAt } as never;
    reviewerSession.value = { token: 'personal', expiresAt, reviewer: { key: 'gabe', head: true, first: 'Gabe' } } as never;
    adminRequest.mockImplementation(async (path) => {
      if (path === 'access') return { authorized: true, coaches: [{ key: 'gabe', first: 'Gabe' }] } as never;
      if (String(path).startsWith('classes')) return [] as never;
      if (path === 'square') return {} as never;
      if (path === 'billing') return { students: [] } as never;
      return [] as never;
    });
  });
  afterEach(async () => {
    await act(async () => render(null, host));
    host.remove();
    resetBackNav();
    deviceSession.value = null;
    elevation.value = null;
    reviewerSession.value = null;
    vi.resetAllMocks();
  });
  async function open(onClose = vi.fn()) {
    await act(async () => render(<AdminApp coachToken="coach-session" adminToken={null} onClose={onClose} />, host));
    await vi.waitFor(() => expect(dialog()?.querySelector('[data-testid=admin-back-to-attendance]')).toBeTruthy());
    return onClose;
  }
  async function tab(label: string) {
    const b = [...(dialog()?.querySelectorAll('.mima-admin-nav button') ?? [])].find((x) => x.textContent === label) as HTMLButtonElement;
    await act(async () => b.click());
  }
  const current = () => dialog()?.querySelector('.mima-admin-nav [aria-current]')?.textContent;

  it('the header has "Back to Attendance" on every Admin screen; it closes Admin and keeps the session', async () => {
    const onClose = await open();
    for (const label of ['Admin menu', 'Attendance report', 'Billing overview', 'Billing', 'Classes']) {
      await tab(label);
      expect(dialog()?.querySelector('.mima-admin-header [data-testid=admin-back-to-attendance]')?.textContent).toContain('Back to Attendance');
    }
    await act(async () => (dialog()?.querySelector('[data-testid=admin-back-to-attendance]') as HTMLButtonElement).click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(deviceSession.value?.token).toBe('device-session'); // not signed out
    expect(elevation.value?.token).toBe('coach-session');
  });
  it('browser Back walks back through the Admin screens, then back to Attendance; never signs out', async () => {
    const onClose = await open();
    expect(current()).toBe('Classes');
    await tab('Attendance report');
    await tab('Billing');
    expect(current()).toBe('Billing');
    await browserBack();
    expect(current()).toBe('Attendance report');
    await browserBack();
    expect(current()).toBe('Classes');
    expect(onClose).not.toHaveBeenCalled();
    await browserBack();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(deviceSession.value?.token).toBe('device-session');
    expect((history.state as { mimaBackGuard?: boolean })?.mimaBackGuard).toBe(true); // still inside the app
  });
});
