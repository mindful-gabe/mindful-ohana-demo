/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';

it('opens the real Admin board with the attendance fixture adapter and no HTTP data requests', async () => {
  vi.stubEnv('MODE', 'development');
  const fetch = vi.fn(() => Promise.reject(new Error('Unexpected HTTP request')));
  vi.stubGlobal('fetch', fetch);
  const host = document.createElement('div');
  document.body.append(host);

  try {
    const { API_MODE, api } = await import('../src/api');
    const { deviceSession, elevation } = await import('../src/state/store');
    const { reviewerSession } = await import('../src/state/review');
    const { loadOfficeStatus } = await import('../src/state/office');
    const { AdminAppHost, adminAppVisible, openAdminApp } = await import('../src/ui/AdminAppHook');
    expect(API_MODE).toBe('mock');

    const session = await api.coachLogin('gabe', '1111');
    deviceSession.value = session;
    elevation.value = session.coach ?? null;
    reviewerSession.value = session.personal;
    expect((await loadOfficeStatus())?.adminApp).toBe(true);
    expect(adminAppVisible()).toBe(true);

    await act(async () => {
      render(h(AdminAppHost, {}), host);
      await openAdminApp();
    });
    await vi.waitFor(() => {
      const board = document.querySelector('[aria-label="MiMA Admin"]');
      expect(board?.textContent).toContain('Class availability');
      expect(board?.textContent).toContain('Samurai Squad');
    });
    const { requestAdmin } = await import('../src/admin/api');
    const { todayInStudioTz } = await import('../src/domain/dates');
    const today = todayInStudioTz();
    const report = await requestAdmin<{ rows: unknown[] }>(`attendance-report?from=${today}&to=${today}`, {
      coachToken: session.coach!.token, personalToken: session.personal.token,
    });
    expect(report.rows.length).toBeGreaterThan(0);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    await act(async () => render(null, host));
    host.remove();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
