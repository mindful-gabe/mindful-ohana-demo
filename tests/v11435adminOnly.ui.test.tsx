/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CoachMenu } from '../src/ui/CoachMenu';
import { AdminGate } from '../src/admin/AdminGate';
import * as adminApi from '../src/admin/api';
import { reviewerSession } from '../src/state/review';
import { elevation, toast } from '../src/state/store';
import { officeOpen, officeStatus } from '../src/state/office';

let host: HTMLDivElement;
const tick = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount(node: preact.ComponentChildren) {
  host = document.createElement('div'); document.body.appendChild(host);
  await act(async () => { render(node, host); }); await tick();
}
async function click(selector: string) {
  const button = host.querySelector<HTMLButtonElement>(selector);
  expect(button).toBeTruthy();
  await act(async () => { button!.click(); }); await tick();
}
function signIn(key: string) {
  const expiresAt = Date.now() + 60_000;
  reviewerSession.value = { token: 'fixture-personal-session', expiresAt,
    reviewer: { key, label: key, first: key, title: 'Coach', head: false } };
  elevation.value = { token: 'fixture-coach-session', role: 'coach', gymId: 'fixture', expiresAt };
  officeStatus.value = { enabled: true, adminApp: true, adminPeople: ['gabe', 'renee'], adminOffice: true } as never;
}
afterEach(async () => {
  if (host) { await act(async () => { render(null, host); }); host.remove(); }
  vi.restoreAllMocks(); reviewerSession.value = null; elevation.value = null;
  officeStatus.value = null; officeOpen.value = false; toast.value = null;
});

describe('v1.14.35 rendered Admin/Office refusal', () => {
  // v1.14.38 (review R9): the tiles are hidden for a coach the app knows is not Gabe or Renee (the server refuses them anyway)
  it('CoachMenu hides Admin and Office tiles for a known non-admin coach', async () => {
    signIn('milo');
    await mount(<CoachMenu />); await click('[data-testid=coach-menu]');
    expect(host.querySelector('[data-testid=change-my-pin]')).toBeTruthy();
    expect(host.querySelector('[data-testid=admin-app-tile]')).toBeNull();
    expect(host.querySelector('button[title$="(Gabe and Renee)"]')).toBeNull();
  });
  // Gabe 23 Nov 2026: Office and Admin went to the same place: only Office stays when Office opens inside Admin.
  it('Gabe sees Office only (no separate Admin tile) when Office opens inside Admin', async () => {
    signIn('gabe');
    await mount(<CoachMenu />); await click('[data-testid=coach-menu]');
    expect(host.querySelector('[data-testid=admin-app-tile]')).toBeNull();
    expect(host.querySelector('button[title="Admin (Gabe and Renee)"]')).toBeTruthy();
    const labels = [...host.querySelectorAll('.coach-menu__list .office-btn__label')].map((e) => e.textContent);
    // v1.14.64: "Admin" everywhere, never "Office"; still ONE way in
    expect(labels.filter((l) => l === 'Admin')).toHaveLength(1);
    expect(labels.join(' ')).not.toMatch(/Office/);
  });
  it('Gabe keeps the Admin tile where Office is still the separate sheet (MIMA_ADMIN_OFFICE off, LIVE today)', async () => {
    signIn('gabe');
    officeStatus.value = { ...(officeStatus.value as object), adminOffice: false } as never;
    await mount(<CoachMenu />); await click('[data-testid=coach-menu]');
    expect(host.querySelector('[data-testid=admin-app-tile]')).toBeTruthy();
    expect(host.querySelector('button[title="Admin settings (Gabe and Renee)"]')).toBeTruthy();
  });

  // src/admin/AdminGate.tsx:39-49,113-120: HTTP 403 -> denied alert, no protected children,
  // and Back to Attendance remains usable. Mock transport, real rendered gate.
  it('AdminGate renders the refusal state on 403 and lets the coach return to Attendance', async () => {
    const request = vi.spyOn(adminApi, 'requestAdmin').mockRejectedValue(new adminApi.AdminRequestError(403));
    const content = vi.fn(() => <div data-testid="protected-admin">Protected fixture</div>);
    const close = vi.fn();
    await mount(<AdminGate coachToken="fixture-coach-session" reviewer={null} expiresAt={Date.now() + 60_000} onClose={close}>{content}</AdminGate>);
    expect(request).toHaveBeenCalledWith('access', { coachToken: 'fixture-coach-session', personalToken: undefined }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(host.querySelector('[role=alert]')?.textContent).toBe('Admin is limited to Gabe and Renee.');
    expect(host.textContent).not.toContain('Checking admin access');
    expect(content).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid=protected-admin]')).toBeNull();
    await click('.mima-admin-actions button');
    expect(close).toHaveBeenCalledOnce();
  });
});
