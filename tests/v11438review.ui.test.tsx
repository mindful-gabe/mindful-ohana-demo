/** @vitest-environment happy-dom */
// v1.14.38 review findings (app side). R2: the PIN pad takes a 6-8 digit shared PIN (no submit after 4). R6: leaving Coach Mode on
// a shared iPad ends the Office session and the coach's personal session. Mock API; no real PINs.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PinPad } from '../src/ui/PinPad';
import { officeAdminSession } from '../src/state/adminSession';
import { reviewerSession } from '../src/state/review';
import { elevation } from '../src/state/store';
import { coachSessionUntil, endCoachSession } from '../src/state/rosterMode';

let host: HTMLDivElement | null = null;
afterEach(async () => {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
    host = null;
  }
  officeAdminSession.value = null;
  reviewerSession.value = null;
  elevation.value = null;
  coachSessionUntil.value = 0;
});
const key = async (k: string) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
  });

describe('R2: a 6-8 digit shared PIN can be typed', () => {
  it('maxLength 8: no submit after 4 digits; OK (or Enter) submits all 6', async () => {
    const onSubmit = vi.fn(async () => ({ ok: true }));
    host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => render(<PinPad title="Admin PIN" length={4} maxLength={8} onSubmit={onSubmit} />, host!));
    for (const k of '1234') await key(k);
    expect(onSubmit).not.toHaveBeenCalled();
    for (const k of '56') await key(k);
    expect(host.querySelectorAll('.pin-dots i.on')).toHaveLength(6);
    const ok = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'OK') as HTMLButtonElement;
    expect(ok).toBeTruthy();
    await act(async () => {
      ok.click();
    });
    expect(onSubmit).toHaveBeenCalledWith('123456');
  });
  it('fewer than 4 digits: OK says so and sends nothing', async () => {
    const onSubmit = vi.fn(async () => ({ ok: true }));
    host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => render(<PinPad title="Admin PIN" length={4} maxLength={8} onSubmit={onSubmit} />, host!));
    for (const k of '12') await key(k);
    await key('Enter');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(host.textContent).toMatch(/4 to 8 digits/);
  });
  it('the coach pads still submit by themselves at 4 (no maxLength)', async () => {
    const onSubmit = vi.fn(async () => ({ ok: true }));
    host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => render(<PinPad title="Your PIN" length={4} onSubmit={onSubmit} />, host!));
    for (const k of '4826') await key(k);
    expect(onSubmit).toHaveBeenCalledWith('4826');
  });
  it('every shared-PIN pad uses it (Admin / Coach dialogs, studio passcode, Office in Admin)', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('src/ui/Overlays.tsx', 'utf8').match(/maxLength=\{8\}/g)?.length).toBe(2);
    expect(readFileSync('src/ui/App.tsx', 'utf8')).toContain('<PinPad title="Enter Studio Passcode" maxLength={8}');
    expect(readFileSync('src/admin/OfficeInAdmin.tsx', 'utf8')).toContain('maxLength={8}');
  });
});

describe('R6: leaving Coach Mode on a shared iPad ends what opens Admin / Office', () => {
  it('the Office session and the personal session end with Coach Mode', () => {
    const later = Date.now() + 30 * 60_000;
    elevation.value = { token: 'a', role: 'admin', gymId: 'g', expiresAt: later };
    officeAdminSession.value = { token: 'o', role: 'admin', gymId: 'g', expiresAt: later };
    reviewerSession.value = { token: 'p', expiresAt: later, reviewer: { key: 'gabe', label: 'Gabe', title: 'Head Coach', first: 'Gabe', head: true } } as never;
    coachSessionUntil.value = later;
    endCoachSession('exit');
    expect(elevation.value).toBeNull();
    expect(officeAdminSession.value).toBeNull();
    expect(reviewerSession.value).toBeNull(); // happy-dom screen = an iPad, not a phone
  });
});

describe('Office inside Admin (MIMA_ADMIN_OFFICE): the review fixes', () => {
  it('the 3 broken tabs (Suggestions, Leads server log, Lost & Found admin actions) use the Office session inside Admin', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('src/state/suggest.ts', 'utf8')).toMatch(/const t = adminToken\(\);/);
    expect(readFileSync('src/ui/ServerLogPanel.tsx', 'utf8')).toMatch(/const admin = adminToken\(\);/);
    expect(readFileSync('src/state/lostFound.ts', 'utf8')).toMatch(/const a = adminToken\(\);\n  if \(a\) return a;/);
    const { adminToken } = await import('../src/state/adminSession');
    elevation.value = { token: 'coach-session', role: 'coach', gymId: 'g', expiresAt: Date.now() + 60_000 };
    officeAdminSession.value = { token: 'office-admin', role: 'admin', gymId: 'g', expiresAt: Date.now() + 60_000 };
    expect(adminToken()).toBe('office-admin');
  });
  it('the Office session ending is never silent: Office locks with a message; it renews while in use', async () => {
    const { OfficeInAdmin } = await import('../src/admin/OfficeInAdmin');
    const { officeStatus } = await import('../src/state/office');
    const { api } = await import('../src/api');
    officeStatus.value = { enabled: false, pinsOnly: true, admin: true, adminPinSet: true, adminOffice: true, adminPins: true } as never;
    const refresh = vi.spyOn(api, 'refreshCoachSession').mockResolvedValue({ token: 'renewed', role: 'admin', gymId: 'g', expiresAt: Date.now() + 10 * 60_000 });
    officeAdminSession.value = { token: 'office-admin', role: 'admin', gymId: 'g', expiresAt: Date.now() + 2 * 60_000 }; // under 5 min left
    host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => render(<OfficeInAdmin session={{ coachToken: 'c', personalToken: 'demo-reviewer-gabe' }} />, host!));
    await act(async () => {
      window.dispatchEvent(new Event('pointerdown'));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(refresh).toHaveBeenCalledWith('office-admin');
    expect(officeAdminSession.value?.token).toBe('renewed');
    // now let it run out
    await act(async () => {
      officeAdminSession.value = { token: 'old', role: 'admin', gymId: 'g', expiresAt: Date.now() - 1 };
    });
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(host.textContent).toContain('Admin settings locked after 10 minutes without use');
    expect(officeAdminSession.value).toBeNull();
    refresh.mockRestore();
  });
  it('class cards leave Admin; toasts, Messages and PIN sheets show in front of Admin', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('src/ui/OfficeHome.tsx', 'utf8')).toContain('officeLeave.value?.();');
    expect(readFileSync('src/admin/AdminApp.tsx', 'utf8')).toContain("<OfficeInAdmin session={session} onLeave={onClose} />");
    const css = readFileSync('src/admin/admin.css', 'utf8');
    for (const sel of ['.toast', '.modal-wrap', '.msg-sheet']) expect(css).toContain(`body.mima-admin-open ${sel}`);
  });
});
