/** @vitest-environment happy-dom */
// v1.11.0 (Gabe t263u): features that are off keep their tile in the normal place, greyed, "Coming soon", NOT tappable.
// The greyed/real choice comes from the same flags (server /api/office/status) that enable the real tile.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { OfficeStatus } from '../src/api';

const OFF = { enabled: false, admin: false, adminPinSet: false, writes: false, retention: false, lostFound: false, memberships: false, home: false, walkIns: false, print: false, signin: false, belts: false, promotions: false, promotionWrites: false, sotm: false, sotmWrites: false } as unknown as OfficeStatus;

describe('greyed Coming-soon tiles', () => {
  let root: HTMLElement;
  let office: typeof import('../src/state/office');
  beforeEach(async () => {
    office = await import('../src/state/office');
    root = document.createElement('div');
    document.body.appendChild(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
    office.officeStatus.value = null;
    vi.restoreAllMocks();
  });
  const tiles = () => [...root.querySelectorAll<HTMLButtonElement>('[data-soon="1"]')];

  it('Office, Check-ins and Promotions render greyed (disabled, aria-disabled, Coming soon) when their flags are off', async () => {
    const { OfficeButton } = await import('../src/ui/Office');
    const { PromotionsButton } = await import('../src/ui/Promotions');
    const { CheckinsButton } = await import('../src/ui/Retention');
    office.officeStatus.value = OFF;
    await act(async () => render(<><OfficeButton /><CheckinsButton /><PromotionsButton /></>, root));
    const t = tiles();
    expect(t.map((b) => b.dataset.testid)).toEqual(['soon-office', 'soon-checkins', 'soon-promotions']);
    for (const b of t) {
      expect(b.disabled).toBe(true);
      expect(b.getAttribute('aria-disabled')).toBe('true');
      expect(b.className).toContain('is-disabled');
      expect(b.textContent).toContain('Coming soon');
      expect(b.onclick).toBeNull();
    }
  });

  it('tapping a greyed tile does nothing: no PIN pad, no sheet, no API call', async () => {
    const { OfficeButton } = await import('../src/ui/Office');
    const { PromotionsButton } = await import('../src/ui/Promotions');
    const { CheckinsButton } = await import('../src/ui/Retention');
    const promos = await import('../src/state/promotions');
    const retention = await import('../src/state/retention');
    const store = await import('../src/state/store');
    office.officeStatus.value = OFF;
    await act(async () => render(<><OfficeButton /><CheckinsButton /><PromotionsButton /></>, root));
    const pinBefore = store.pinPrompt.value;
    await act(async () => {
      for (const b of tiles()) {
        b.click();
        b.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        b.dispatchEvent(new Event('pointerup', { bubbles: true }));
      }
    });
    expect(promos.promotionsOpen.value).toBe(false);
    expect(retention.retentionOpen.value).toBe(false);
    expect(office.officeOpen.value).toBe(false);
    expect(store.pinPrompt.value).toEqual(pinBefore);
    expect(store.pinPrompt.value).toBeNull();
  });

  it('the same tiles are real buttons (enabled, tappable) when the flags are on', async () => {
    const { OfficeButton } = await import('../src/ui/Office');
    const { PromotionsButton } = await import('../src/ui/Promotions');
    const { CheckinsButton } = await import('../src/ui/Retention');
    office.officeStatus.value = { ...OFF, enabled: true, retention: true, promotions: true } as OfficeStatus;
    await act(async () => render(<><OfficeButton /><CheckinsButton /><PromotionsButton /></>, root));
    expect(tiles().length).toBe(0);
    const real = [...root.querySelectorAll<HTMLButtonElement>('button.office-btn')];
    expect(real.length).toBe(3);
    expect(real.every((b) => !b.disabled)).toBe(true);
  });

  it('nothing renders until the status is known (no flash of greyed tiles), and Left-behind greys too', async () => {
    const { OfficeButton } = await import('../src/ui/Office');
    await act(async () => render(<OfficeButton />, root));
    expect(root.querySelector('button')).toBeNull();
    const { LeftBehindButton } = await import('../src/ui/LostFound');
    const rm = await import('../src/state/rosterMode');
    const store = await import('../src/state/store');
    store.elevation.value = { token: 't', role: 'coach', gymId: 'x', expiresAt: Date.now() + 600_000 } as never;
    rm.coachSessionUntil.value = Date.now() + 600_000;
    office.officeStatus.value = OFF;
    await act(async () => render(<LeftBehindButton />, root));
    const b = root.querySelector<HTMLButtonElement>('[data-testid="soon-lostfound"]');
    expect(b).not.toBeNull();
    expect(b!.disabled).toBe(true);
    store.elevation.value = null as never;
    rm.coachSessionUntil.value = 0;
  });

  it('Clock in and My hours (v1.13.0): live tiles unless the server says MIMA_PAYROLL_CLOCK=0 (then the same greyed SoonTile, no handlers)', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync('src/ui/CoachMenu.tsx', 'utf8'));
    expect(src).toMatch(/payrollOn\(\) \? <ClockInTile \/> : <SoonTile label="Clock in"/);
    expect(src).toMatch(/payrollOn\(\) \? <MyHoursTile \/> : <SoonTile label="My hours"/);
    const dis = await import('node:fs').then((fs) => fs.readFileSync('src/ui/Disabled.tsx', 'utf8'));
    const soon = dis.slice(dis.indexOf('export function SoonTile'));
    expect(soon).not.toMatch(/onClick/);
    const { v15 } = await import('../src/config/v15');
    expect(v15.features.payrollStatement).toBe(false);
  });
});
