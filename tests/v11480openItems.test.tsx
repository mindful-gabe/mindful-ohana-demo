/** @vitest-environment happy-dom */
// v1.14.80 (CALAHR 3:15 PM items 1 + 2): ONE open-items count. From the same fixture the bell badge, the bell panel heading (and
// the sum of its rows), the Coach tools menu, the Admin tile and the Admin rows (Messages + Check-ins + Notifications) all show the
// same number; before every source has loaded none of them shows a number (first load never jumps). Made-up people; no network.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { demoRetentionStudents, demoRetentionWindow } from '../src/api/mock/retentionFixtures';
import { officeStatus } from '../src/state/office';
import { elevation } from '../src/state/store';
import { resetRosterModes, startCoachSession } from '../src/state/rosterMode';
import { messages, purgeStaleWeekAbsences, WEEK_ABSENCE_PURGE_STORAGE, type ProposedMessage } from '../src/state/messages';
import { actionItems, resetActionItems } from '../src/state/actionItems';
import { loadRetention, openConcernCount, retentionStudents, retentionWindows } from '../src/state/retention';
import { notificationsOpen, personalNotifications } from '../src/state/notifications';
import { openItems, openItemsBadge } from '../src/state/openItems';
import { NotificationsBell, NotificationsPanel } from '../src/ui/Notifications';
import { AdminHubTile, adminHubCount, hubItems } from '../src/ui/AdminHub';
import { todayInStudioTz } from '../src/domain/dates';

const draft = (id: string, over: Partial<ProposedMessage> = {}): ProposedMessage => ({ id, kind: 'parent-note', rowId: '', studentName: 'Sample', classLabel: '', date: '2026-11-27',
  guardianName: null, guardianPhone: null, text: 'Aloha', prevText: null, status: 'proposed', createdAt: Date.now(), note: '', ...over });
let host: HTMLElement;
const draw = async (v: preact.VNode) => { await act(async () => { render(null, host); render(v, host); }); return host; };

beforeEach(() => {
  resetRosterModes();
  resetActionItems();
  retentionStudents.value = null; retentionWindows.value = [];
  host = document.createElement('div'); document.body.appendChild(host);
});
afterEach(async () => {
  await act(async () => render(null, host)); host.remove();
  officeStatus.value = null; elevation.value = null; messages.value = []; personalNotifications.value = []; notificationsOpen.value = false;
  vi.restoreAllMocks();
});

async function fixture(clockV2 = true) {
  officeStatus.value = { enabled: true, adminHub: true, actionItems: true, retention: true, clockV2, promotions: false } as never;
  elevation.value = { token: 'coach-fixture', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 };
  startCoachSession();
  messages.value = [draft('m1'), draft('m2'), draft('m3', { status: 'approved' }), draft('m4', { status: 'sent' })]; // 3 open texts
  actionItems.value = [
    { id: 'recDemolnJaOeXWwl', priority: 'High', section: 'today', category: 'Other' },
    { id: 'recDemoRygDRlDSJd', priority: 'Normal', section: 'today', category: 'Other' },
    { id: 'recDemoZIOZpratTZ', priority: 'Critical', section: 'upcoming', category: 'Other' },
  ] as never; // 2 in Today
  personalNotifications.value = [{ id: 'auto:1', type: 'clock', coachKey: 'milo', coachName: 'Milo', createdAt: new Date().toISOString() }] as never; // 1
}

describe('one open-items count (CALAHR item 1)', () => {
  it.each([true, false])('the bell, panel, Coach menu and Admin agree after loading (Clock V2: %s)', async (clockV2) => {
    await fixture(clockV2);
    // Check-ins not loaded yet: not ready, so no surface shows a number (no 66 -> 86 jump)
    expect(openItems.value.ready).toBe(false);
    expect(openItemsBadge.value).toBe(0);
    expect((await draw(h(NotificationsBell, {}))).querySelector('.msg-bell__count')).toBeNull();
    // Check-ins load
    const today = todayInStudioTz();
    vi.spyOn(api, 'getRetentionStudents').mockResolvedValue(demoRetentionStudents(today));
    vi.spyOn(api, 'getRetentionWindow').mockImplementation(async (w: number) => demoRetentionWindow(today, w));
    await act(async () => { await loadRetention(true); });
    const checkins = openConcernCount.value;
    expect(checkins).toBeGreaterThan(0);
    const total = 3 + 2 + checkins + 1;
    expect(openItems.value).toMatchObject({ ready: true, total });
    // Open the panel with the same button that shows the badge.
    vi.spyOn(api, 'getNotifications').mockResolvedValue({ items: personalNotifications.value });
    const bell = await draw(h(NotificationsBell, {}));
    expect(bell.querySelector('.msg-bell__count')!.textContent).toBe(String(total));
    await act(async () => {
      bell.querySelector<HTMLButtonElement>('.msg-bell')!.click();
      await vi.waitFor(() => expect(notificationsOpen.value).toBe(true));
    });
    const panel = await draw(h(NotificationsPanel, {}));
    expect(panel.querySelector('[data-testid=bell-heading]')!.textContent).toBe(`Open items (${total})`); // v1.14.89: was 'Notifications (N)'
    const rowSum = [...panel.querySelectorAll('[data-testid=bell-rows] [data-count]')].reduce((n, b) => n + Number(b.getAttribute('data-count')), 0);
    expect(rowSum).toBe(total);
    expect(panel.textContent).toContain('Messages (5)'); // v1.14.89: texts 3 + Action items 2, the same name as the Admin row
    // v1.14.89 (CALAHR item 11): the breakdown uses the Admin sheet's names and adds up to the total
    const parts = panel.querySelector('[data-testid=bell-breakdown]')!.textContent!;
    // v1.14.128 (CALAHR item e): written as a sum that ends with the bell's number
    expect(parts).toBe(`Messages 5 + Check-ins ${checkins} + Clock & reminders 1 = ${total}`);
    expect([...parts.split('=')[0].matchAll(/(\d+)/g)].reduce((n, m) => n + Number(m[1]), 0)).toBe(total);
    expect(panel.textContent).toContain(`Check-ins (${checkins})`);
    // 3. Coach menu / Admin tile
    expect(adminHubCount()).toBe(total);
    const tile = await draw(h(AdminHubTile, {}));
    expect(tile.querySelector('.office-btn__count')!.textContent).toBe(String(total));
    // 4. Admin rows: Messages + Check-ins + Notifications = the same total
    const rows = hubItems();
    expect(rows.find((r) => r.key === 'messages')!.count).toBe(5);
    expect(rows.find((r) => r.key === 'checkins')!.count).toBe(checkins);
    expect(rows.reduce((n, r) => n + r.count, 0)).toBe(total);
    expect(rows.find((r) => r.key === 'notifications')!.label).toBe('Clock & reminders'); // v1.14.89: never a second 'Notifications'
  });
  it('a later load with the same data gives the same number (no drift)', async () => {
    await fixture();
    const today = todayInStudioTz();
    vi.spyOn(api, 'getRetentionStudents').mockResolvedValue(demoRetentionStudents(today));
    vi.spyOn(api, 'getRetentionWindow').mockImplementation(async (w: number) => demoRetentionWindow(today, w));
    await act(async () => { await loadRetention(true); });
    const first = openItemsBadge.value;
    await act(async () => { await loadRetention(true); });
    messages.value = [...messages.value];
    expect(openItemsBadge.value).toBe(first);
  });
});

describe('stale week-absence drafts (the 1.14.71 rule) are dropped once per iPad', () => {
  it('untouched week-absence drafts go; edited / approved / other cards stay; runs once', () => {
    localStorage.removeItem(WEEK_ABSENCE_PURGE_STORAGE);
    localStorage.setItem('mima.weekAbsenceQueued', JSON.stringify({ x: '2026-11-25' }));
    const list = [draft('a', { weekAbsence: true }), draft('b', { weekAbsence: true, edited: true }), draft('c', { weekAbsence: true, status: 'approved' }), draft('d')];
    expect(purgeStaleWeekAbsences(list).map((m) => m.id)).toEqual(['b', 'c', 'd']);
    expect(localStorage.getItem('mima.weekAbsenceQueued')).toBeNull();
    expect(purgeStaleWeekAbsences(list).map((m) => m.id)).toEqual(['a', 'b', 'c', 'd']); // second time: no-op
  });
});
