/** @vitest-environment happy-dom */
// A3 & A6.4 row P1 (Admin side): Admin sidebar nesting behind MIMA_ADMIN_SIDEBAR_NESTED.
// Synthetic fixture data only.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminApp from '../src/admin/AdminApp';
import { adminDestinations, type AdminDestination } from '../src/admin/AdminMenu';
import {
  ADMIN_SIDEBAR_MORE_STORAGE_KEY,
  AdminSidebar,
  readPersistedSidebarExpanded,
} from '../src/admin/AdminSidebar';
import { createPlaceholderBadgeProvider } from '../src/admin/adminSidebarBadges';
import {
  DEVELOPER_PAGES,
  MAX_SIDEBAR_OPTIONS_PER_LIST,
  QUO_INBOX_URL,
  buildAdminSidebarTree,
  collectReachableDestinations,
  validateSidebarNestingLimit,
  type AdminSidebarGroupNode,
} from '../src/admin/adminSidebarModel';
import { requestAdmin } from '../src/admin/api';
import { officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { deviceSession, elevation } from '../src/state/store';
import type { AdminClass } from '../src/admin/types';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error {
    constructor(readonly status: number) {
      super('Request failed');
    }
  },
}));

const adminRequest = vi.mocked(requestAdmin);

const sampleClass: AdminClass = {
  id: 'cls_example_1',
  name: 'Example Monday Minis',
  code: 'EX_01',
  status: 'Active: Current',
  capacity: 12,
  filled: 8,
  available: 4,
  square: { status: 'checked', available: 4 },
  enrollments: [],
};

let host: HTMLDivElement;

function dialog(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>('.mima-admin-overlay');
}

function expandAllGroups(container: HTMLElement) {
  for (let pass = 0; pass < 4; pass++) {
    const collapsed = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[data-sidebar-node][aria-expanded="false"]'),
    );
    if (!collapsed.length) break;
    for (const btn of collapsed) {
      act(() => btn.click());
    }
  }
}

function allFeaturesOn(developerPagesVisible: boolean) {
  return {
    nestedEnabled: true,
    canViewAdminDoToday: true,
    developerPagesVisible,
    trendsEnabled: true,
    contactsEnabled: true,
    flagsViewEnabled: true,
    waitlistEnabled: true,
    birthdaysEnabled: true,
    officeEnabled: true,
    doTodayEnabled: true,
    groupTextsEnabled: true,
  };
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
  localStorage.clear();
  officeStatus.value = null;
  deviceSession.value = null;
  elevation.value = null;
  reviewerSession.value = null;
});

describe('Admin sidebar nesting model (MIMA_ADMIN_SIDEBAR_NESTED)', () => {
  it('places Renee order first with <= 7 (6) top-level rows for both Gabe and Renee and nests everything else in More', () => {
    for (const role of [
      { name: 'Gabe', dev: true },
      { name: 'Renee', dev: false },
    ]) {
      const tree = buildAdminSidebarTree(allFeaturesOn(role.dev));
      expect(tree.length, `${role.name} top-level count`).toBeLessThanOrEqual(7);
      expect(tree.map((n) => n.label)).toEqual([
        'Enrollments',
        'Members do today',
        'Prospects do today',
        'Memberships & billing',
        'Group texts & messages',
        'More',
      ]);
      expect(validateSidebarNestingLimit(tree, MAX_SIDEBAR_OPTIONS_PER_LIST)).toEqual([]);

      // Enrollments is #1 and defaults open; Members/Prospects do today are 1-tap destinations.
      expect(tree[0]).toMatchObject({ kind: 'group', id: 'enrollments-group', defaultExpanded: true });
      expect(tree[1]).toMatchObject({ kind: 'destination', id: 'members-do-today', destination: 'members-do-today' });
      expect(tree[2]).toMatchObject({ kind: 'destination', id: 'prospects-do-today', destination: 'prospects-do-today' });
      expect(tree[3]).toMatchObject({ kind: 'group', id: 'memberships-group', label: 'Memberships & billing' });
      expect(tree[4]).toMatchObject({ kind: 'group', id: 'messages-group', label: 'Group texts & messages' });

      const messages = tree[4] as AdminSidebarGroupNode;
      expect(messages.children.map((c) => c.label)).toEqual(['Group texts (preview)', 'Inbox (opens Quo)']);
      expect(messages.children[1]).toMatchObject({ kind: 'external-link', href: QUO_INBOX_URL });

      const more = tree[5] as AdminSidebarGroupNode;
      expect(more.kind).toBe('group');
      expect(more.id).toBe('more');
      expect(more.defaultExpanded).toBe(false);
      if (role.dev) {
        expect(more.children.map((c) => c.label)).toEqual([
          'Students & families',
          'Attendance',
          'Studio & Admin settings',
          'Developer',
        ]);
      } else {
        expect(more.children.map((c) => c.label)).toEqual([
          'Students & families',
          'Attendance',
          'Studio & Admin settings',
        ]);
      }

      // Every visible destination is reachable; Renee never sees developer pages.
      const reachable = collectReachableDestinations(tree);
      const expectedDests: AdminDestination[] = [
        ...adminDestinations.map((d) => d.key).filter((k) => role.dev || !DEVELOPER_PAGES.has(k)),
        'members-do-today',
        'prospects-do-today',
        'group-texts',
      ];
      expect(reachable.slice().sort()).toEqual(expectedDests.slice().sort());
    }
  });

  it('never exceeds 7 top-level or nested rows across flag combinations, both roles, and extra destinations', () => {
    const extraDestinations = [
      ...adminDestinations,
      ...Array.from({ length: 12 }, (_, idx) => ({
        key: `example-extra-${idx + 1}`,
        label: `Example extra ${idx + 1}`,
        detail: 'Synthetic extra screen',
      })),
    ];

    for (const dev of [true, false]) {
      for (const doTodayEnabled of [true, false]) {
        for (const groupTextsEnabled of [true, false]) {
          for (const officeInboxEnabled of [true, false]) {
            for (const showAdminDoTodayPlaceholder of [true, false]) {
              const tree = buildAdminSidebarTree({
                nestedEnabled: true,
                canViewAdminDoToday: true,
                developerPagesVisible: dev,
                trendsEnabled: true,
                contactsEnabled: true,
                flagsViewEnabled: true,
                waitlistEnabled: true,
                birthdaysEnabled: true,
                officeEnabled: true,
                doTodayEnabled,
                groupTextsEnabled,
                officeInboxEnabled,
                showAdminDoTodayPlaceholder,
                showMassSmsPlaceholder: !groupTextsEnabled,
                destinations: extraDestinations,
              });
              expect(tree.length).toBeLessThanOrEqual(7);
              expect(validateSidebarNestingLimit(tree, MAX_SIDEBAR_OPTIONS_PER_LIST)).toEqual([]);
            }
          }
        }
      }
    }
  });

  it('bubbles badge sums inside More onto the More row for both Gabe and Renee without changing badge computation', () => {
    const provider = createPlaceholderBadgeProvider({
      'trials-waitlist': 2,
      'members-do-today': 4,
      'prospects-do-today': 5,
      'billing-gaps': 3,
      inbox: 1,
      'group-texts': 2,
      students: 2,
      contacts: 1,
      attendance: 3,
      birthdays: 4,
      'data-health': 6,
    });

    // Gabe sees Developer (data-health = 6), so More = 2 + 1 + 3 + 4 + 6 = 16
    const gabeTree = buildAdminSidebarTree({ ...allFeaturesOn(true), badgeProvider: provider });
    const gabeById = new Map(gabeTree.map((n) => [n.id, n]));
    expect(gabeById.get('enrollments-group')?.badgeCount).toBe(2);
    expect(gabeById.get('members-do-today')?.badgeCount).toBe(4);
    expect(gabeById.get('prospects-do-today')?.badgeCount).toBe(5);
    expect(gabeById.get('memberships-group')?.badgeCount).toBe(3);
    expect(gabeById.get('messages-group')?.badgeCount).toBe(3); // 1 + 2
    expect(gabeById.get('more')?.badgeCount).toBe(16);

    // Renee does NOT see Developer, so hidden data-health count is excluded: More = 2 + 1 + 3 + 4 = 10
    const reneeTree = buildAdminSidebarTree({ ...allFeaturesOn(false), badgeProvider: provider });
    const reneeById = new Map(reneeTree.map((n) => [n.id, n]));
    expect(reneeById.get('more')?.badgeCount).toBe(10);

    // Render collapsed More and confirm badge + ARIA announcement on the More button.
    act(() =>
      render(
        <AdminSidebar
          nodes={reneeTree}
          activeScreen="classes"
          mobileOpen={false}
          nested
          onCloseMobile={vi.fn()}
          onSelect={vi.fn()}
        />,
        host,
      ),
    );
    const moreBtn = host.querySelector<HTMLButtonElement>('button[data-sidebar-node="more"]')!;
    expect(moreBtn.getAttribute('aria-expanded')).toBe('false');
    expect(moreBtn.getAttribute('aria-label')).toBe('More, 10 to look at');
    const moreBadge = host.querySelector<HTMLElement>('[data-sidebar-badge="more"]')!;
    expect(moreBadge.textContent).toBe('10');
    expect(moreBadge.getAttribute('data-badge-tone')).toBe('alert');
  });

  it('flag off (nestedEnabled: false) returns today’s exact sidebar tree unchanged', () => {
    const offDefault = buildAdminSidebarTree({
      canViewAdminDoToday: true,
      trendsEnabled: true,
      contactsEnabled: true,
      flagsViewEnabled: true,
      waitlistEnabled: true,
      birthdaysEnabled: true,
      officeEnabled: true,
      doTodayEnabled: true,
      groupTextsEnabled: true,
    });
    const offExplicit = buildAdminSidebarTree({
      nestedEnabled: false,
      canViewAdminDoToday: true,
      trendsEnabled: true,
      contactsEnabled: true,
      flagsViewEnabled: true,
      waitlistEnabled: true,
      birthdaysEnabled: true,
      officeEnabled: true,
      doTodayEnabled: true,
      groupTextsEnabled: true,
    });
    expect(offExplicit).toEqual(offDefault);
    expect(offExplicit.map((n) => n.label)).toEqual([
      'Actions needed',
      'Enrollments',
      'Memberships',
      'Students',
      'Group texts (preview)',
      'More',
    ]);
  });
});

describe('AdminSidebar nested UI: More persistence, keyboard nav, ARIA, and flag-off parity', () => {
  it('expands/collapses More and persists state per device in localStorage across remounts', () => {
    const tree = buildAdminSidebarTree(allFeaturesOn(false));

    // Initial mount: More starts collapsed and storage is empty.
    act(() =>
      render(
        <AdminSidebar
          nodes={tree}
          activeScreen="classes"
          mobileOpen={false}
          nested
          onCloseMobile={vi.fn()}
          onSelect={vi.fn()}
        />,
        host,
      ),
    );
    const moreBtn = () => host.querySelector<HTMLButtonElement>('button[data-sidebar-node="more"]')!;
    expect(moreBtn().getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('#mima-sidebar-group-more')).toBeNull();

    // Expand More + Students & families subgroup -> persisted to localStorage.
    act(() => moreBtn().click());
    expect(moreBtn().getAttribute('aria-expanded')).toBe('true');
    const morePanel = host.querySelector<HTMLElement>('#mima-sidebar-group-more')!;
    expect(morePanel).not.toBeNull();
    expect(morePanel.getAttribute('role')).toBe('group');
    expect(morePanel.getAttribute('aria-label')).toBe('More');

    const studentsSubBtn = host.querySelector<HTMLButtonElement>('button[data-sidebar-node="more-students"]')!;
    act(() => studentsSubBtn.click());
    expect(readPersistedSidebarExpanded()).toEqual({ more: true, 'more-students': true });
    expect(localStorage.getItem(ADMIN_SIDEBAR_MORE_STORAGE_KEY)).toBeTruthy();

    // Unmount and remount on the same device -> More and Students & families restore expanded.
    act(() => render(null, host));
    act(() =>
      render(
        <AdminSidebar
          nodes={tree}
          activeScreen="classes"
          mobileOpen={false}
          nested
          onCloseMobile={vi.fn()}
          onSelect={vi.fn()}
        />,
        host,
      ),
    );
    expect(moreBtn().getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector<HTMLButtonElement>('button[data-sidebar-node="more-students"]')!.getAttribute('aria-expanded')).toBe('true');

    // Collapse More -> persisted as false and stays collapsed on remount.
    act(() => moreBtn().click());
    expect(moreBtn().getAttribute('aria-expanded')).toBe('false');
    expect(readPersistedSidebarExpanded().more).toBe(false);

    act(() => render(null, host));
    act(() =>
      render(
        <AdminSidebar
          nodes={tree}
          activeScreen="classes"
          mobileOpen={false}
          nested
          onCloseMobile={vi.fn()}
          onSelect={vi.fn()}
        />,
        host,
      ),
    );
    expect(moreBtn().getAttribute('aria-expanded')).toBe('false');
  });

  it('handles malformed localStorage safely and reveals an active screen inside More', () => {
    localStorage.setItem(ADMIN_SIDEBAR_MORE_STORAGE_KEY, '{not valid json');
    expect(readPersistedSidebarExpanded()).toEqual({});

    const tree = buildAdminSidebarTree(allFeaturesOn(false));
    act(() =>
      render(
        <AdminSidebar
          nodes={tree}
          activeScreen="birthdays"
          mobileOpen={false}
          nested
          onCloseMobile={vi.fn()}
          onSelect={vi.fn()}
        />,
        host,
      ),
    );
    // Active screen inside More automatically expands More and Studio & Admin settings.
    expect(host.querySelector('button[data-sidebar-node="more"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('button[data-sidebar-node="more-studio"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('button[data-sidebar-destination="birthdays"]')?.getAttribute('aria-current')).toBe('page');
  });

  it('does not read or write localStorage when nested flag is OFF', () => {
    localStorage.setItem(ADMIN_SIDEBAR_MORE_STORAGE_KEY, JSON.stringify({ more: true }));
    const tree = buildAdminSidebarTree({ canViewAdminDoToday: true, nestedEnabled: false });

    act(() =>
      render(
        <AdminSidebar
          nodes={tree}
          activeScreen="classes"
          mobileOpen={false}
          nested={false}
          onCloseMobile={vi.fn()}
          onSelect={vi.fn()}
        />,
        host,
      ),
    );
    const moreBtn = host.querySelector<HTMLButtonElement>('button[data-sidebar-node="more"]')!;
    // Flag off ignores persisted state and starts collapsed.
    expect(moreBtn.getAttribute('aria-expanded')).toBe('false');
    act(() => moreBtn.click());
    expect(moreBtn.getAttribute('aria-expanded')).toBe('true');
    // Collapsing does not overwrite localStorage when flag is off.
    act(() => moreBtn.click());
    expect(JSON.parse(localStorage.getItem(ADMIN_SIDEBAR_MORE_STORAGE_KEY)!)).toEqual({ more: true });
  });

  it('supports keyboard navigation: ArrowDown/Up/Home/End, ArrowRight/Left expand & focus, Escape collapses group', () => {
    const tree = buildAdminSidebarTree(allFeaturesOn(true));
    act(() =>
      render(
        <AdminSidebar
          nodes={tree}
          activeScreen="classes"
          mobileOpen={false}
          nested
          onCloseMobile={vi.fn()}
          onSelect={vi.fn()}
        />,
        host,
      ),
    );

    const nav = host.querySelector<HTMLElement>('#mima-admin-sidebar-nav')!;
    const press = (key: string) =>
      act(() => {
        nav.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });

    const enrollmentsBtn = host.querySelector<HTMLButtonElement>('button[data-sidebar-node="enrollments-group"]')!;
    const moreBtn = host.querySelector<HTMLButtonElement>('button[data-sidebar-node="more"]')!;
    enrollmentsBtn.focus();

    // End jumps to More (last visible item when More is collapsed).
    press('End');
    expect(document.activeElement).toBe(moreBtn);

    // Home jumps back to Enrollments (first item).
    press('Home');
    expect(document.activeElement).toBe(enrollmentsBtn);

    // ArrowDown from Enrollments moves into its first child (Classes).
    press('ArrowDown');
    expect(document.activeElement).toBe(host.querySelector('button[data-sidebar-destination="classes"]'));

    // ArrowUp moves back to Enrollments.
    press('ArrowUp');
    expect(document.activeElement).toBe(enrollmentsBtn);

    // Jump to More, ArrowRight expands More (persisted), second ArrowRight enters first child (Students & families).
    press('End');
    expect(document.activeElement).toBe(moreBtn);
    expect(moreBtn.getAttribute('aria-expanded')).toBe('false');
    press('ArrowRight');
    expect(moreBtn.getAttribute('aria-expanded')).toBe('true');
    expect(readPersistedSidebarExpanded().more).toBe(true);
    expect(document.activeElement).toBe(moreBtn);

    press('ArrowRight');
    const studentsSubBtn = host.querySelector<HTMLButtonElement>('button[data-sidebar-node="more-students"]')!;
    expect(document.activeElement).toBe(studentsSubBtn);

    // ArrowLeft on collapsed child moves focus back to More; second ArrowLeft collapses More.
    press('ArrowLeft');
    expect(document.activeElement).toBe(moreBtn);
    expect(moreBtn.getAttribute('aria-expanded')).toBe('true');
    press('ArrowLeft');
    expect(moreBtn.getAttribute('aria-expanded')).toBe('false');
    expect(readPersistedSidebarExpanded().more).toBe(false);

    // Re-expand More, move into child, press Escape -> collapses More and restores focus to More.
    press('ArrowRight');
    press('ArrowRight');
    expect(document.activeElement).toBe(host.querySelector('button[data-sidebar-node="more-students"]'));
    press('Escape');
    expect(moreBtn.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(moreBtn);
  });

  it('keeps every <ul> at <= 7 direct <li> children and enforces >= 44px Safari-12-safe CSS', () => {
    const tree = buildAdminSidebarTree(allFeaturesOn(true));
    act(() =>
      render(
        <AdminSidebar
          nodes={tree}
          activeScreen="classes"
          mobileOpen={false}
          nested
          onCloseMobile={vi.fn()}
          onSelect={vi.fn()}
        />,
        host,
      ),
    );
    expandAllGroups(host);

    const lists = Array.from(host.querySelectorAll('ul'));
    expect(lists.length).toBeGreaterThan(2);
    for (const ul of lists) {
      const directItems = Array.from(ul.children).filter((el) => el.tagName === 'LI');
      expect(directItems.length).toBeLessThanOrEqual(7);
    }

    const css = readFileSync('src/admin/admin-sidebar.css', 'utf8');
    const minHeights = [...css.matchAll(/min-height:\s*(\d+)px/g)].map((m) => Number(m[1]));
    expect(minHeights.length).toBeGreaterThan(0);
    for (const h of minHeights) expect(h).toBeGreaterThanOrEqual(44);
    expect(css).not.toMatch(/\binset:/);
  });
});

describe('AdminApp integration: MIMA_ADMIN_SIDEBAR_NESTED ON vs OFF', () => {
  function setupSession(reviewerKey: 'gabe' | 'renee', first: string) {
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

  function mockAdminApi(nestedEnabled: boolean) {
    adminRequest.mockImplementation(async (path) => {
      if (path === 'access') return { authorized: true, coaches: [{ key: 'renee', first: 'Renee' }] } as never;
      if (path === 'admin-sidebar/status') return { enabled: true, nestedEnabled, canViewAdminDoToday: true } as never;
      if (path === 'do-today/status') return { enabled: true } as never;
      if (path === 'group-texts/status') return { enabled: true, approveEnabled: false } as never;
      if (path === 'attendance-trends/status') return { enabled: true } as never;
      if (path === 'feature-flags/status') return { enabled: true } as never;
      if (path === 'trials-waitlist/status') return { enabled: true } as never;
      if (path === 'birthdays/status') return { enabled: true } as never;
      if (path === 'contacts/status') return { enabled: true } as never;
      if (path === 'admin-declutter/status') return { enabled: false } as never;
      if (path === 'enrollment-actions/status') return { enabled: false } as never;
      if (path === 'classes?view=summary' || path === 'classes?view=rosters') return [sampleClass] as never;
      if (path === 'square') return { EX_01: sampleClass.square } as never;
      return [] as never;
    });
  }

  it('renders Renee-ordered 6-item sidebar when nestedEnabled is true for both Gabe and Renee', async () => {
    for (const who of [
      { key: 'renee' as const, first: 'Renee' },
      { key: 'gabe' as const, first: 'Gabe' },
    ]) {
      setupSession(who.key, who.first);
      mockAdminApi(true);

      await act(async () => render(<AdminApp coachToken="coach-session" adminToken={null} onClose={vi.fn()} />, host));
      await vi.waitFor(() => expect(dialog()?.querySelector('[data-sidebar-nested="true"]')).not.toBeNull());

      const topList = dialog()!.querySelector<HTMLUListElement>('ul[data-sidebar-list-depth="0"]')!;
      const topLabels = Array.from(topList.children).map(
        (li) => li.querySelector('.mima-admin-sidebar-label')?.textContent?.trim(),
      );
      expect(topLabels.length).toBeLessThanOrEqual(7);
      expect(topLabels).toEqual([
        'Enrollments',
        'Members do today',
        'Prospects do today',
        'Memberships & billing',
        'Group texts & messages',
        'More',
      ]);

      await act(async () => render(null, host));
    }
  });

  it('keeps today’s exact sidebar order when nestedEnabled is false', async () => {
    setupSession('renee', 'Renee');
    mockAdminApi(false);

    await act(async () => render(<AdminApp coachToken="coach-session" adminToken={null} onClose={vi.fn()} />, host));
    await vi.waitFor(() => expect(dialog()?.querySelector('[data-testid="admin-sidebar"]')).not.toBeNull());

    expect(dialog()?.querySelector('[data-sidebar-nested="true"]')).toBeNull();
    const topList = dialog()!.querySelector<HTMLUListElement>('ul[data-sidebar-list-depth="0"]')!;
    const topLabels = Array.from(topList.children).map(
      (li) => li.querySelector('.mima-admin-sidebar-label')?.textContent?.trim(),
    );
    expect(topLabels).toEqual([
      'Actions needed',
      'Enrollments',
      'Memberships',
      'Students',
      'Group texts (preview)',
      'More',
    ]);
  });
});
