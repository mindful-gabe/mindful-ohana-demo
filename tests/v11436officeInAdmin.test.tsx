/** @vitest-environment happy-dom */
// v1.14.36 (Gabe 22 Nov 2:23 PM approved, item 8; flag MIMA_ADMIN_OFFICE): the in-app Office moves into Admin ("Office & settings"),
// one place for settings, reached from the coach menu, with Admin's "Back to Attendance". TEST on, LIVE off. Mock API.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { adminOfficeEnabled } from '../server/adminAccess.mjs';
import { AdminMenu } from '../src/admin/AdminMenu';
import { OfficeInAdmin } from '../src/admin/OfficeInAdmin';
import { adminToken, officeAdminSession } from '../src/state/adminSession';
import { officeOpen, officeStatus, openOffice } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { elevation } from '../src/state/store';
import { setTestTool } from '../src/testTools';

const later = () => Date.now() + 60_000;
let host: HTMLDivElement | null = null;
async function mount(node: preact.ComponentChild) {
  host = document.createElement('div');
  document.body.appendChild(host);
  await act(async () => render(node, host!));
  return host;
}
afterEach(async () => {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
    host = null;
  }
  officeAdminSession.value = null;
  officeStatus.value = null;
  officeOpen.value = false;
  elevation.value = null;
  reviewerSession.value = null;
});

describe('v1.14.36 MIMA_ADMIN_OFFICE', () => {
  it('TEST on, LIVE off by default; =1 / =0 decide; MIMA_FLAG_DEFAULTS=0 turns the TEST default off', () => {
    expect(adminOfficeEnabled({}, 'test')).toBe(true);
    expect(adminOfficeEnabled({}, 'production')).toBe(false);
    expect(adminOfficeEnabled({ MIMA_ADMIN_OFFICE: '1' }, 'production')).toBe(true);
    expect(adminOfficeEnabled({ MIMA_ADMIN_OFFICE: '0' }, 'test')).toBe(false);
    expect(adminOfficeEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
  });
  it('the Admin menu shows "Office & settings" only with the flag on', async () => {
    const off = await mount(<AdminMenu onSelect={() => {}} />);
    expect(off.textContent).not.toContain('Admin settings');
    await act(async () => render(<AdminMenu onSelect={() => {}} officeEnabled />, off));
    expect(off.textContent).toContain('Admin settings'); // v1.14.64: was "Office & settings"
  });
});

describe('v1.14.36 Office inside Admin', () => {
  it('locked: asks Gabe or Renee for their own PIN; Milo is told Admin is limited', async () => {
    setTestTool('latencyMs', 0);
    officeStatus.value = { enabled: false, pinsOnly: true, admin: false, adminPinSet: true, adminOffice: true } as never;
    const el = await mount(<OfficeInAdmin session={{ coachToken: 'c', personalToken: 'demo-reviewer-milo' }} />);
    // v1.14.43: it first tries Milo's sign-in (refused: not Gabe or Renee), then shows the PIN pad
    for (let i = 0; i < 40 && !el.textContent?.includes('your own PIN'); i++) await act(async () => new Promise((r) => setTimeout(r, 25)));
    expect(el.textContent).toContain('Gabe or Renee: your own PIN');
    expect(adminToken()).toBeNull();
    // v1.14.37 (Gabe 5:17 PM): PINs are numbers only, so this is the number pad (no letters field)
    expect(el.querySelector('input.pin-text')).toBeNull();
    for (const k of '2222') { // Milo's demo PIN
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
      });
    }
    // v1.14.38 (review R2): the pad takes 4 to 8 digits, so OK submits (an Admin PIN can be longer than 4)
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    });
    for (let i = 0; i < 20 && !el.textContent?.includes('limited'); i++) await act(async () => new Promise((r) => setTimeout(r, 25)));
    expect(el.textContent, el.textContent ?? '').toContain('Admin is limited to Gabe and Renee.');
    expect(adminToken()).toBeNull();
  });
  it('unlocked: the Office panel is part of the Admin page (no full-screen layer, no Close button) and the session is its own', async () => {
    officeStatus.value = { enabled: false, pinsOnly: true, admin: true, adminPinSet: true, adminOffice: true, adminPins: true } as never;
    elevation.value = { token: 'coach-session', role: 'coach', gymId: 'g', expiresAt: later() };
    officeAdminSession.value = { token: 'office-admin', role: 'admin', gymId: 'g', expiresAt: later() };
    expect(adminToken()).toBe('office-admin');
    expect(elevation.value?.token).toBe('coach-session'); // Admin keeps running on its own session
    const el = await mount(<OfficeInAdmin session={{ coachToken: 'coach-session', personalToken: 'demo-reviewer-gabe' }} />);
    const panel = el.querySelector('.office') as HTMLElement;
    expect(panel.classList.contains('office--embedded')).toBe(true);
    expect(panel.getAttribute('role')).toBe('region');
    expect([...el.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Close')).toBe(false);
    expect(el.textContent).toContain('PINs');
  });
  it('the coach menu\'s Office tile opens Admin (not the old sheet) when the flag is on', async () => {
    officeStatus.value = { enabled: true, admin: false, adminPinSet: true, adminApp: true, adminOffice: true } as never;
    elevation.value = { token: 'coach-session', role: 'coach', gymId: 'g', expiresAt: later() };
    reviewerSession.value = { token: 'demo-reviewer-gabe', expiresAt: later(), reviewer: { key: 'gabe', label: 'Gabe', title: 'Head Coach', first: 'Gabe', head: true } } as never;
    expect(await openOffice()).toBe(true);
    expect(officeOpen.value).toBe(false); // the full-screen Office sheet did not open
  });
});

describe('v1.14.36 Admin header styling (found in the real-browser check)', () => {
  it('"Back to Attendance" has its own class (.mima-admin-back is the profile\'s 44px arrow, which hid the text)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/admin/AdminApp.tsx', 'utf8');
    expect(src).toMatch(/class="mima-admin-close mima-admin-attendance-back" data-testid="admin-back-to-attendance"/);
    const css = readFileSync('src/admin/admin.css', 'utf8');
    expect(css).toMatch(/\.mima-admin \.mima-admin-attendance-back \{[^}]*color: #fff/);
    expect(css).toMatch(/\.mima-admin \.office__tab\.office__tab--on \{/);
  });
});

describe('v1.14.43 (CALAHR 23 Nov C) one sign-in', () => {
  it('Gabe already signed in: Office opens with no second PIN', async () => {
    setTestTool('latencyMs', 0);
    officeStatus.value = { enabled: false, pinsOnly: true, admin: false, adminPinSet: true, adminOffice: true, adminPins: true } as never;
    const el = await mount(<OfficeInAdmin session={{ coachToken: 'c', personalToken: 'demo-reviewer-gabe' }} />);
    for (let i = 0; i < 40 && !adminToken(); i++) await act(async () => new Promise((r) => setTimeout(r, 25)));
    expect(adminToken()).not.toBeNull();
    expect(el.textContent).not.toContain('Gabe or Renee: your own PIN');
  });
});
