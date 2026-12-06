/** @vitest-environment happy-dom */
// v1.14.34 (Gabe 22 Nov 2026, item 7), the app side: "Change my PIN" in the coach menu; after a head-coach reset the login goes
// straight to "choose a new PIN" (current PIN already typed) and then signs in with the new one; Office > PINs has
// "Reset to starting PIN"; every request carries this browser's device id (the lockout is per device). Mock API.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { api, ApiError } from '../src/api';
import { changePinOpen, signInCoach } from '../src/state/coachLogin';
import { deviceSession } from '../src/state/store';
import { ChangePinSheet } from '../src/ui/CoachLogin';
import { deviceId } from '../src/api/http/httpAdapter';

const tick = async () => {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
afterEach(() => {
  vi.restoreAllMocks();
  changePinOpen.value = null;
  deviceSession.value = null;
});

describe('v1.14.34 forced PIN change after a reset', () => {
  it('the temporary (reset) number PIN at the login opens "choose a new PIN" (no current-PIN step), then signs in with the new PIN', async () => {
    const login = vi.spyOn(api, 'coachLogin').mockRejectedValueOnce(new ApiError(409, 'must_change', 'Your PIN was reset by the head coach. Choose a new PIN to continue.'));
    const change = vi.spyOn(api, 'changeMyPin').mockResolvedValue({ ok: true } as never);
    const r = await signInCoach('milo', '3817');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/reset by the head coach/);
    expect(changePinOpen.value).toEqual({ coach: 'milo', forced: { current: '3817' } });

    const host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => render(<ChangePinSheet />, host));
    expect(host.textContent).toContain('choose a new PIN');
    expect(host.textContent).not.toContain('your current PIN');
    expect(host.textContent).not.toContain('3817'); // the PIN is never shown
    const press = async (s: string) => {
      for (const k of s) await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
      });
      await tick();
    };
    login.mockResolvedValueOnce({ token: 'd', role: 'device', gymId: 'g', expiresAt: Date.now() + 60_000, coach: { token: 'c', role: 'coach', gymId: 'g', expiresAt: Date.now() + 60_000 }, personal: { token: 'p', expiresAt: Date.now() + 60_000, reviewer: { key: 'milo', label: 'Coach Milo', title: 'Coach', first: 'Milo', head: false } } } as never);
    await press('2946');
    expect(host.textContent).toContain('new PIN again');
    await press('2946');
    expect(change).toHaveBeenCalledWith({ coach: 'milo', currentPin: '3817', newPin: '2946', confirmPin: '2946' });
    expect(login).toHaveBeenLastCalledWith('milo', '2946', { remember: true });
    expect(deviceSession.value?.token).toBe('d'); // signed in
    expect(changePinOpen.value).toBeNull();
    await act(async () => render(null, host));
    host.remove();
  });
});

describe('v1.14.34 menu, Office and device id', () => {
  it('the coach menu says "Change my PIN"', () => {
    expect(readFileSync('src/ui/CoachMenu.tsx', 'utf8')).toContain('<span class="office-btn__label">Change my PIN</span>');
  });
  it('Office > PINs has "Reset" (to a temporary 4-number PIN, v1.14.37) and shows who must choose a new PIN (never the PIN)', () => {
    const src = readFileSync('src/ui/AdminCoachPins.tsx', 'utf8');
    expect(src).toContain('Reset (temporary PIN, they choose a new one)');
    expect(src).toContain("action === 'reset' ? { action, key, newPin: a, confirmPin: b, currentAdminPin: cur }");
    expect(src).not.toMatch(/first 4 letters/);
    expect(src).toContain("run('reset')");
    expect(src).toContain('must choose a new PIN at next sign-in');
  });
  it('the device id is random, well-formed and stable in this browser', () => {
    localStorage.removeItem('mima:device-id');
    const a = deviceId();
    expect(a).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(deviceId()).toBe(a);
    localStorage.removeItem('mima:device-id');
  });
  it('every API request sends it (X-Mima-Device)', () => {
    expect(readFileSync('src/api/http/httpAdapter.ts', 'utf8')).toMatch(/'X-Mima-Device': deviceId\(\)/);
  });
});
