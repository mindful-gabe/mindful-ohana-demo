/** @vitest-environment happy-dom */
import { openItems } from '../src/state/openItems';
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminApp from '../src/admin/AdminApp';
import { DoTodayScreen } from '../src/admin/DoTodayScreen';
import {
  MAX_SIDEBAR_OPTIONS_PER_LIST,
  QUO_INBOX_URL,
  buildAdminSidebarTree,
  validateSidebarNestingLimit,
  type AdminSidebarGroupNode,
} from '../src/admin/adminSidebarModel';
import { requestAdmin } from '../src/admin/api';
import type { AdminClass } from '../src/admin/types';
import { api } from '../src/api';
import { demoOffice } from '../src/api/mock/officeFixtures';
import { addDays } from '../src/domain/dates';
import type { DoTodayEvent } from '../src/domain/doToday';
import { officeAdminSession } from '../src/state/adminSession';
import { officeData, officeError, officeGuardians, officeLoading, officeMarks, officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { deviceSession, elevation } from '../src/state/store';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error {
    constructor(readonly status: number) {
      super('Request failed');
    }
  },
}));

const adminRequest = vi.mocked(requestAdmin);
const TODAY = '2026-11-23';

const sampleClass: AdminClass = {
  id: 'class1',
  name: 'Monday Minis',
  code: 'ID_01',
  status: 'Active: Current',
  capacity: 8,
  filled: 6,
  available: 2,
  square: { status: 'checked', available: 2 },
  enrollments: [],
};

let host: HTMLDivElement;

function dialog(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>('.mima-admin-overlay');
}

function setupAdminSession(reviewerKey: 'gabe' | 'renee' = 'renee', first = 'Renee') {
  const expiresAt = Date.now() + 60_000;
  deviceSession.value = { role: 'device', token: 'device-session', expiresAt } as never;
  elevation.value = { role: 'coach', token: 'coach-session', expiresAt } as never;
  reviewerSession.value = {
    token: 'personal-session',
    expiresAt,
    reviewer: { key: reviewerKey, head: reviewerKey === 'gabe', first },
  } as never;
  officeStatus.value = { adminApp: true, adminOffice: true } as never;
}

function mockAdminApi(opts: { sidebarEnabled: boolean; doTodayEnabled: boolean }) {
  adminRequest.mockImplementation(async (path) => {
    if (path === 'access') return { authorized: true, coaches: [{ key: 'renee', first: 'Renee' }] } as never;
    if (path === 'admin-sidebar/status') return { enabled: opts.sidebarEnabled, canViewAdminDoToday: true } as never;
    if (path === 'do-today/status') return { enabled: opts.doTodayEnabled } as never;
    if (path === 'admin-declutter/status') return { enabled: false } as never;
    if (path === 'attendance-trends/status') return { enabled: true } as never;
    if (path === 'feature-flags/status') return { enabled: true } as never;
    if (path === 'trials-waitlist/status') return { enabled: true } as never;
    if (path === 'birthdays/status') return { enabled: true } as never;
    if (path === 'contacts/status') return { enabled: true } as never;
    if (path === 'classes?view=summary') return [sampleClass] as never;
    if (path === 'classes?view=rosters') return [sampleClass] as never;
    if (path === 'square') return { ID_01: sampleClass.square } as never;
    return [] as never;
  });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  localStorage.clear();
  vi.clearAllMocks();
});

afterEach(async () => {
  await act(async () => {
    render(null, host);
  });
  host.remove();
  officeData.value = null;
  officeError.value = null;
  officeLoading.value = false;
  officeMarks.value = {};
  officeGuardians.value = {};
  officeStatus.value = null;
  officeAdminSession.value = null;
  deviceSession.value = null;
  elevation.value = null;
  reviewerSession.value = null;
  localStorage.clear();
});

describe('MIMA_DO_TODAY sidebar wiring (flag OFF vs flag ON)', () => {
  it('keeps Prospects do today and Members do today disabled with Coming soon when flag is OFF', async () => {
    const offTree = buildAdminSidebarTree({ canViewAdminDoToday: true, doTodayEnabled: false });
    const actionsOff = offTree[0] as AdminSidebarGroupNode;
    expect(actionsOff.children.find((c) => c.id === 'prospects-do-today')?.kind).toBe('coming-soon');
    expect(actionsOff.children.find((c) => c.id === 'members-do-today')?.kind).toBe('coming-soon');
    expect(validateSidebarNestingLimit(offTree, MAX_SIDEBAR_OPTIONS_PER_LIST)).toEqual([]);

    setupAdminSession('renee', 'Renee');
    officeData.value = demoOffice(TODAY);
    mockAdminApi({ sidebarEnabled: true, doTodayEnabled: false });

    await act(async () => render(<AdminApp coachToken="coach-session" adminToken={null} onClose={vi.fn()} />, host));
    await vi.waitFor(() => expect(dialog()?.querySelector('[data-testid="admin-sidebar"]')).not.toBeNull());

    const prospectsBtn = dialog()!.querySelector<HTMLButtonElement>('button[data-sidebar-node="prospects-do-today"]')!;
    const membersBtn = dialog()!.querySelector<HTMLButtonElement>('button[data-sidebar-node="members-do-today"]')!;
    expect(prospectsBtn.disabled).toBe(true);
    expect(prospectsBtn.getAttribute('data-coming-soon')).toBe('true');
    expect(membersBtn.disabled).toBe(true);
    expect(membersBtn.getAttribute('data-coming-soon')).toBe('true');

    await act(async () => {
      prospectsBtn.click();
      membersBtn.click();
    });
    expect(dialog()?.querySelector('[data-testid="dotoday-screen-prospects"]')).toBeNull();
    expect(dialog()?.querySelector('[data-testid="dotoday-screen-members"]')).toBeNull();
  });

  it('wires Prospects do today and Members do today into AdminSidebar when flag is ON, with live badges and <= 7 limit', async () => {
    const onTree = buildAdminSidebarTree({
      canViewAdminDoToday: true,
      doTodayEnabled: true,
      trendsEnabled: true,
      contactsEnabled: true,
      flagsViewEnabled: true,
      waitlistEnabled: true,
      birthdaysEnabled: true,
      officeEnabled: true,
    });
    const actionsOn = onTree[0] as AdminSidebarGroupNode;
    expect(actionsOn.children.find((c) => c.id === 'prospects-do-today')).toMatchObject({
      kind: 'destination',
      destination: 'prospects-do-today',
    });
    expect(actionsOn.children.find((c) => c.id === 'members-do-today')).toMatchObject({
      kind: 'destination',
      destination: 'members-do-today',
    });
    expect(validateSidebarNestingLimit(onTree, MAX_SIDEBAR_OPTIONS_PER_LIST)).toEqual([]);

    setupAdminSession('renee', 'Renee');
    officeData.value = demoOffice(TODAY);
    mockAdminApi({ sidebarEnabled: true, doTodayEnabled: true });

    await act(async () => render(<AdminApp coachToken="coach-session" adminToken={null} onClose={vi.fn()} />, host));
    await vi.waitFor(() =>
      expect(dialog()?.querySelector<HTMLButtonElement>('button[data-sidebar-destination="prospects-do-today"]')).not.toBeNull(),
    );

    // Live due badges rolled up into Actions needed
    const pBadge = Number(dialog()?.querySelector('[data-sidebar-badge="prospects-do-today"]')?.textContent ?? '0');
    const mBadge = Number(dialog()?.querySelector('[data-sidebar-badge="members-do-today"]')?.textContent ?? '0');
    const totalBadge = Number(dialog()?.querySelector('[data-sidebar-badge="actions-needed"]')?.textContent ?? '0');
    expect(pBadge).toBeGreaterThan(0);
    expect(mBadge).toBeGreaterThan(0);
    // v1.14.102 (CALAHR item 14): Actions needed shows the bell's open-items count once it has loaded (Do today rows keep their own)
    expect(totalBadge).toBe(openItems.value.ready ? openItems.value.total : pBadge + mBadge);

    // Navigate to Prospects do today
    const prospectsBtn = dialog()!.querySelector<HTMLButtonElement>('button[data-sidebar-destination="prospects-do-today"]')!;
    await act(async () => prospectsBtn.click());
    expect(dialog()?.querySelector('[data-testid="dotoday-screen-prospects"]')).not.toBeNull();
    expect(dialog()?.textContent).toContain('Hana Stonebridge');
    expect(dialog()?.textContent).not.toContain('Koa Former'); // former prospect hidden
    expect(dialog()?.textContent).not.toContain('Noelani Brooks'); // member not mixed in

    // Navigate to Members do today
    const membersBtn = dialog()!.querySelector<HTMLButtonElement>('button[data-sidebar-destination="members-do-today"]')!;
    await act(async () => membersBtn.click());
    expect(dialog()?.querySelector('[data-testid="dotoday-screen-members"]')).not.toBeNull();
    expect(dialog()?.textContent).toContain('Noelani Brooks');
    expect(dialog()?.textContent).toContain('Sky Delacruz');
    expect(dialog()?.textContent).not.toContain('Hana Stonebridge'); // prospect not mixed in
  });
});

describe('DoTodayScreen cards, sort toggle, history panel, stale fade, and read-only safety', () => {
  const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };

  it('defaults to Relevance sort, toggles to Due date up/down, persists sort choice, and renders why/reply/next-step/stale fade', async () => {
    const data = demoOffice(TODAY);
    const writeSpies = (['officeAction', 'officeUndo', 'sendSms', 'reviewSend'] as const).map((k) => vi.spyOn(api, k));

    await act(async () =>
      render(<DoTodayScreen audience="prospects" session={session} initialData={data} />, host),
    );

    const cardIds = () =>
      Array.from(host.querySelectorAll<HTMLElement>('[data-testid="dotoday-card"]')).map(
        (el) => el.getAttribute('data-student-id'),
      );

    // Default sort is relevance
    expect(host.querySelector('[data-testid="dotoday-sort-relevance"]')?.getAttribute('aria-pressed')).toBe('true');
    const byRelevance = cardIds();
    // CALAHR E (23 Nov 2026): stale Luka (205d overdue) is not in Due now at all; he is under Old & stale.
    expect(byRelevance).not.toContain('recDemomVytISNhKn');
    expect(byRelevance).not.toContain('recDemoZZBwcMHefg'); // former prospect hidden
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="dotoday-tab-stale"]')!.click());

    // Stale card is faded and labelled "Stale: close or reschedule?"
    const staleCard = host.querySelector<HTMLElement>('[data-student-id="recDemomVytISNhKn"]')!;
    expect(staleCard.getAttribute('data-stale')).toBe('true');
    expect(staleCard.getAttribute('data-faded')).toBe('true');
    expect(staleCard.querySelector('[data-testid="dotoday-stale-prompt"]')?.textContent).toContain('Stale: close or reschedule?');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="dotoday-tab-due"]')!.click());
    expect(cardIds()).toEqual(byRelevance);

    // Every card has why, suggested reply, next step, History button, and Quo link
    const firstCard = host.querySelector<HTMLElement>('[data-testid="dotoday-card"]')!;
    expect(firstCard.querySelector('[data-testid="dotoday-why"]')?.textContent).toContain('Why here:');
    expect(firstCard.querySelector<HTMLTextAreaElement>('[data-testid="dotoday-suggested-reply"]')?.value).toContain('Aloha');
    expect(firstCard.querySelector('[data-testid="dotoday-next-step"]')?.textContent).toContain('Suggested next step');
    expect(firstCard.querySelector('[data-testid="dotoday-quo-link"]')?.getAttribute('href')).toBe(QUO_INBOX_URL);

    // Toggle to Due date ascending (oldest due first -> stale Luka jumps to #1)
    const dueAscBtn = host.querySelector<HTMLButtonElement>('[data-testid="dotoday-sort-due-asc"]')!;
    await act(async () => dueAscBtn.click());
    expect(dueAscBtn.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem('mima.dotoday.sort')).toBe('due-asc');
    const dues = () => Array.from(host.querySelectorAll<HTMLElement>('[data-testid="dotoday-card"]')).map((el) => el.getAttribute('data-due') || '9999-12-31');
    expect(dues()).toEqual([...dues()].sort());

    // Toggle to Due date descending (latest due first -> today's tasks first, stale Luka last)
    const dueDescBtn = host.querySelector<HTMLButtonElement>('[data-testid="dotoday-sort-due-desc"]')!;
    await act(async () => dueDescBtn.click());
    expect(dueDescBtn.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem('mima.dotoday.sort')).toBe('due-desc');
    expect(dues()).toEqual([...dues()].sort().reverse());

    // Expand Next step date chips and verify <= 7 options in every control group
    const activeCard = host.querySelector<HTMLElement>('[data-testid="dotoday-card"]')!;
    const changeDateBtn = Array.from(activeCard.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Change date'),
    )!;
    await act(async () => changeDateBtn.click());
    const dateChips = activeCard.querySelectorAll('[data-testid^="dotoday-date-chip-"]');
    expect(dateChips.length).toBe(6);
    expect(dateChips.length).toBeLessThanOrEqual(7);
    expect(host.querySelectorAll('[role="tablist"] [role="tab"]').length).toBeLessThanOrEqual(7);
    expect(host.querySelectorAll('[data-testid^="dotoday-sort-"]').length).toBeLessThanOrEqual(7);

    // Zero write API calls
    for (const spy of writeSpies) expect(spy).not.toHaveBeenCalled();
  });

  it('opens one-tap conversation history with inline event markers and closes cleanly on Escape', async () => {
    const data = demoOffice(TODAY);
    const eventsByStudent: Record<string, DoTodayEvent[]> = {
      recDemoQOgidocddG: [
        { id: 'ev1', kind: 'purchase', date: TODAY, summary: 'Bought Mini Ninjas uniform', source: 'square' },
        { id: 'ev2', kind: 'release-signed', date: addDays(TODAY, -1), summary: 'Waiver signed online', source: 'airtable' },
      ],
    };

    await act(async () =>
      render(
        <DoTodayScreen
          audience="prospects"
          session={session}
          initialData={data}
          extras={{ eventsByStudent }}
        />,
        host,
      ),
    );

    const hanaCard = host.querySelector<HTMLElement>('[data-student-id="recDemoQOgidocddG"]')!;
    const historyBtn = hanaCard.querySelector<HTMLButtonElement>('[data-testid="dotoday-history-btn"]')!;
    await act(async () => historyBtn.click());

    const pane = host.querySelector('[data-testid="dotoday-history-pane"]')!;
    expect(pane).not.toBeNull();
    expect(pane.textContent).toContain('Hana Stonebridge');
    expect(pane.textContent).toContain('Bought Mini Ninjas uniform');
    expect(pane.textContent).toContain('Waiver signed online');
    expect(pane.querySelector('[data-event-kind="purchase"]')).not.toBeNull();
    expect(pane.querySelector('[data-event-kind="release-signed"]')).not.toBeNull();

    // Escape closes the history pane
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('[data-testid="dotoday-history-pane"]')).toBeNull();
  });

  it('shows Coming up and Old & stale tabs on Members do today and enforces zero server/ imports in src/', async () => {
    const data = demoOffice(TODAY);
    await act(async () =>
      render(<DoTodayScreen audience="members" session={session} initialData={data} />, host),
    );

    // Due now has Noelani (card link), Sky (pause); Mina (stale) is only under Old & stale (CALAHR E)
    expect(host.textContent).toContain('Noelani Brooks');
    expect(host.textContent).toContain('Sky Delacruz');
    expect(host.textContent).not.toContain('Mina Tavares');
    expect(host.textContent).not.toContain('Kai Aloha'); // scheduled 4 days out -> Coming up

    // Switch to Coming up tab
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="dotoday-tab-coming-up"]')!.click());
    expect(host.textContent).toContain('Kai Aloha');

    // Switch to Old & stale tab
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="dotoday-tab-stale"]')!.click());
    expect(host.textContent).toContain('Mina Tavares');
    expect(host.textContent).not.toContain('Noelani Brooks');

    // Static check: no src/ file we added imports from server/ or calls write endpoints
    for (const file of ['src/domain/doToday.ts', 'src/admin/DoTodayScreen.tsx', 'src/admin/useDoToday.ts']) {
      const src = readFileSync(file, 'utf8');
      expect(src).not.toMatch(/from\s+['"][^'"]*server\//);
      expect(src).not.toMatch(/\b(officeAction|officeUndo|sendSms|reviewSend)\b/);
    }
  });
});
