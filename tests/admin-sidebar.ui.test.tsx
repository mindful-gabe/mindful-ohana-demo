/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminApp from '../src/admin/AdminApp';
import { adminDestinations, type AdminDestination } from '../src/admin/AdminMenu';
import { AdminSidebar } from '../src/admin/AdminSidebar';
import { createPlaceholderBadgeProvider } from '../src/admin/adminSidebarBadges';
import {
  MAX_SIDEBAR_OPTIONS_PER_LIST,
  QUO_INBOX_URL,
  buildAdminSidebarTree,
  collectReachableDestinations,
  validateSidebarNestingLimit,
  type AdminSidebarGroupNode,
  type AdminSidebarNode,
} from '../src/admin/adminSidebarModel';
import { requestAdmin } from '../src/admin/api';
import { officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { deviceSession, elevation } from '../src/state/store';
import type { AdminBilling, AdminClass } from '../src/admin/types';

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

const sampleBilling: AdminBilling = {
  students: [{
    id: 'student1',
    name: 'Test Learner',
    memberships: [{
      id: 'm1',
      name: 'Minis plan',
      status: 'Active',
      monthlyRate: 125,
      billingSystem: 'Spark',
      enrollments: [],
    }],
  }],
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

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  vi.clearAllMocks();
});

afterEach(async () => {
  await act(async () => {
    render(null, host);
  });
  host.remove();
  officeStatus.value = null;
  deviceSession.value = null;
  elevation.value = null;
  reviewerSession.value = null;
});

describe('Admin sidebar model & nesting limit (<= 7 per list)', () => {
  it('follows Gabe-approved top-level order and Actions needed nested order (Inbox first)', () => {
    const tree = buildAdminSidebarTree({
      canViewAdminDoToday: true, showAdminDoTodayPlaceholder: true, showMassSmsPlaceholder: true,
      trendsEnabled: true,
      contactsEnabled: true,
      flagsViewEnabled: true,
      waitlistEnabled: true,
      birthdaysEnabled: true,
      officeEnabled: true,
    });

    expect(tree.map((node) => node.label)).toEqual([
      'Actions needed',
      'Enrollments',
      'Memberships',
      'Students',
      'Send mass SMS',
      'More',
    ]);
    expect(tree.length).toBeLessThanOrEqual(MAX_SIDEBAR_OPTIONS_PER_LIST);

    const actions = tree[0] as AdminSidebarGroupNode;
    expect(actions.kind).toBe('group');
    expect(actions.defaultExpanded).toBe(true);
    expect(actions.badgeTone).toBe('accent');
    expect(actions.children.map((child) => child.label)).toEqual([
      'Inbox (opens Quo)',
      'Prospects do today',
      'Members do today',
      'Admin do today',
    ]);
    expect(actions.children[0]).toMatchObject({
      kind: 'external-link',
      href: QUO_INBOX_URL,
      label: 'Inbox (opens Quo)',
    });
  });

  it('never exceeds 7 options in any list across flag combinations and extra unknown destinations', () => {
    const scenarios = [
      { canViewAdminDoToday: true, showAdminDoTodayPlaceholder: true, showMassSmsPlaceholder: true, trendsEnabled: true, contactsEnabled: true, flagsViewEnabled: true, waitlistEnabled: true, birthdaysEnabled: true, officeEnabled: true },
      { canViewAdminDoToday: false, trendsEnabled: false, contactsEnabled: false, flagsViewEnabled: false, waitlistEnabled: false, birthdaysEnabled: false, officeEnabled: false },
      {
        canViewAdminDoToday: true, showAdminDoTodayPlaceholder: true, showMassSmsPlaceholder: true,
        trendsEnabled: true,
        contactsEnabled: true,
        flagsViewEnabled: true,
        waitlistEnabled: true,
        birthdaysEnabled: true,
        officeEnabled: true,
        destinations: [
          ...adminDestinations,
          ...Array.from({ length: 12 }, (_, idx) => ({
            key: `extra-screen-${idx + 1}`,
            label: `Extra screen ${idx + 1}`,
            detail: 'Future screen',
          })),
        ],
      },
    ];

    for (const opts of scenarios) {
      const tree = buildAdminSidebarTree(opts);
      expect(validateSidebarNestingLimit(tree)).toEqual([]);
    }

    // Confirm the validator itself flags a list longer than 7 items.
    const tooLong: AdminSidebarNode[] = Array.from({ length: 8 }, (_, idx) => ({
      kind: 'coming-soon',
      id: `item-${idx}`,
      label: `Item ${idx}`,
      note: 'Coming soon',
      badgeKey: `item-${idx}`,
      badgeCount: 0,
      alwaysShowBadge: false,
    }));
    expect(validateSidebarNestingLimit(tooLong)).toEqual([
      { parentId: 'root', parentLabel: 'Top-level sidebar', count: 8, limit: 7 },
    ]);
  });

  it('renders every <ul> in the sidebar DOM with at most 7 direct <li> children', () => {
    const tree = buildAdminSidebarTree({
      canViewAdminDoToday: true, showAdminDoTodayPlaceholder: true, showMassSmsPlaceholder: true,
      trendsEnabled: true,
      contactsEnabled: true,
      flagsViewEnabled: true,
      waitlistEnabled: true,
      birthdaysEnabled: true,
      officeEnabled: true,
    });

    act(() => render(
      <AdminSidebar
        nodes={tree}
        activeScreen="classes"
        mobileOpen={false}
        onCloseMobile={vi.fn()}
        onSelect={vi.fn()}
      />,
      host,
    ));
    expandAllGroups(host);

    const lists = Array.from(host.querySelectorAll('ul'));
    expect(lists.length).toBeGreaterThan(1);
    for (const ul of lists) {
      const directItems = Array.from(ul.children).filter((el) => el.tagName === 'LI');
      expect(directItems.length).toBeLessThanOrEqual(7);
    }
  });
});

describe('Admin sidebar badge roll-up & placeholder provider', () => {
  it('defaults to 0 placeholders and rolls up nested counts to every ancestor group', () => {
    const placeholderTree = buildAdminSidebarTree({
      canViewAdminDoToday: true, showAdminDoTodayPlaceholder: true, showMassSmsPlaceholder: true,
      trendsEnabled: true,
      contactsEnabled: true,
      flagsViewEnabled: true,
      waitlistEnabled: true,
      birthdaysEnabled: true,
      officeEnabled: true,
    });
    const placeholderActions = placeholderTree[0] as AdminSidebarGroupNode;
    expect(placeholderActions.badgeCount).toBe(0);
    for (const child of placeholderActions.children) {
      expect(child.badgeCount).toBe(0);
    }

    const provider = createPlaceholderBadgeProvider({
      inbox: 3,
      'prospects-do-today': 5,
      'members-do-today': 2,
      'admin-do-today': 4,
      'trials-waitlist': 2,
      'pause-returns': 1,
      'billing-gaps': 6,
      'data-health': 2,
      birthdays: 1,
      // Invalid / negative values normalize safely to 0.
      classes: -3,
      students: Number.NaN,
    });

    const tree = buildAdminSidebarTree({
      canViewAdminDoToday: true, showAdminDoTodayPlaceholder: true, showMassSmsPlaceholder: true,
      trendsEnabled: true,
      contactsEnabled: true,
      flagsViewEnabled: true,
      waitlistEnabled: true,
      birthdaysEnabled: true,
      officeEnabled: true,
      badgeProvider: provider,
    });

    const byId = new Map(tree.map((n) => [n.id, n]));
    expect(byId.get('actions-needed')?.badgeCount).toBe(14);
    expect(byId.get('enrollments-group')?.badgeCount).toBe(3);
    expect(byId.get('memberships-group')?.badgeCount).toBe(6);
    expect(byId.get('students-group')?.badgeCount).toBe(0);
    expect(byId.get('more')?.badgeCount).toBe(3);

    act(() => render(
      <AdminSidebar
        nodes={tree}
        activeScreen="classes"
        mobileOpen={false}
        onCloseMobile={vi.fn()}
        onSelect={vi.fn()}
      />,
      host,
    ));
    expandAllGroups(host);

    expect(host.querySelector('[data-sidebar-badge="actions-needed"]')?.textContent).toBe('14');
    expect(host.querySelector('[data-sidebar-badge="inbox"]')?.textContent).toBe('3');
    expect(host.querySelector('[data-sidebar-badge="prospects-do-today"]')?.textContent).toBe('5');
    expect(host.querySelector('[data-sidebar-badge="members-do-today"]')?.textContent).toBe('2');
    expect(host.querySelector('[data-sidebar-badge="admin-do-today"]')?.textContent).toBe('4');
    expect(host.querySelector('[data-sidebar-badge="enrollments-group"]')?.textContent).toBe('3');
    expect(host.querySelector('[data-sidebar-badge="memberships-group"]')?.textContent).toBe('6');
    expect(host.querySelector('[data-sidebar-badge="more"]')?.textContent).toBe('3');
    expect(host.querySelector('[data-sidebar-badge="more-setup"]')?.textContent).toBe('2');
    expect(host.querySelector('[data-sidebar-badge="more-studio"]')?.textContent).toBe('1');
  });

  it('hides Admin do today and excludes its badge from Actions needed when canViewAdminDoToday is false', () => {
    const provider = createPlaceholderBadgeProvider({
      inbox: 3,
      'prospects-do-today': 5,
      'members-do-today': 2,
      'admin-do-today': 9,
    });

    const hiddenTree = buildAdminSidebarTree({
      canViewAdminDoToday: false,
      badgeProvider: provider,
    });
    const actions = hiddenTree[0] as AdminSidebarGroupNode;
    expect(actions.children.map((c) => c.id)).toEqual(['inbox', 'prospects-do-today', 'members-do-today']);
    expect(actions.badgeCount).toBe(10); // 3 + 5 + 2 (9 excluded)

    act(() => render(
      <AdminSidebar
        nodes={hiddenTree}
        activeScreen="classes"
        mobileOpen={false}
        onCloseMobile={vi.fn()}
        onSelect={vi.fn()}
      />,
      host,
    ));
    expect(host.querySelector('[data-sidebar-node="admin-do-today"]')).toBeNull();
    expect(host.querySelector('[data-sidebar-badge="actions-needed"]')?.textContent).toBe('10');
  });
});

describe('Admin sidebar reachability, Quo link, and Coming soon items', () => {
  it('makes every existing adminDestinations screen reachable and keeps unbuilt items disabled with Coming soon', () => {
    const onSelect = vi.fn();
    const tree = buildAdminSidebarTree({
      canViewAdminDoToday: true, showAdminDoTodayPlaceholder: true, showMassSmsPlaceholder: true,
      trendsEnabled: true,
      contactsEnabled: true,
      flagsViewEnabled: true,
      waitlistEnabled: true,
      birthdaysEnabled: true,
      officeEnabled: true,
    });

    expect(collectReachableDestinations(tree).slice().sort()).toEqual(
      adminDestinations.map((d) => d.key).slice().sort(),
    );

    act(() => render(
      <AdminSidebar
        nodes={tree}
        activeScreen="classes"
        mobileOpen={false}
        onCloseMobile={vi.fn()}
        onSelect={onSelect}
      />,
      host,
    ));
    expandAllGroups(host);

    // Inbox opens Quo in a new tab safely.
    const inboxLink = host.querySelector<HTMLAnchorElement>('a[data-sidebar-node="inbox"]');
    expect(inboxLink).not.toBeNull();
    expect(inboxLink!.textContent).toContain('Inbox (opens Quo)');
    expect(inboxLink!.getAttribute('href')).toBe(QUO_INBOX_URL);
    expect(inboxLink!.getAttribute('target')).toBe('_blank');
    expect(inboxLink!.getAttribute('rel')).toBe('noopener noreferrer');

    // Coming soon items are greyed/disabled and do nothing on click.
    for (const id of ['prospects-do-today', 'members-do-today', 'admin-do-today', 'send-mass-sms']) {
      const btn = host.querySelector<HTMLButtonElement>(`button[data-sidebar-node="${id}"]`);
      expect(btn).not.toBeNull();
      expect(btn!.disabled).toBe(true);
      expect(btn!.getAttribute('data-coming-soon')).toBe('true');
      expect(btn!.textContent).toContain('Coming soon');
      act(() => btn!.click());
    }
    expect(onSelect).not.toHaveBeenCalled();

    // Every existing AdminDestination button invokes onSelect with the exact key.
    const clicked = new Set<AdminDestination>();
    for (const dest of adminDestinations) {
      const btn = host.querySelector<HTMLButtonElement>(`button[data-sidebar-destination="${dest.key}"]`);
      expect(btn, `Expected sidebar button for ${dest.key}`).not.toBeNull();
      act(() => btn!.click());
      expect(onSelect).toHaveBeenCalledWith(dest.key);
      clicked.add(dest.key);
    }
    expect([...clicked].sort()).toEqual(adminDestinations.map((d) => d.key).sort());
  });
});

describe('AdminApp integration: flag OFF = old menu, flag ON = left sidebar shell', () => {
  function setupSession(reviewerKey: 'gabe' | 'renee' | 'milo' = 'gabe', first = 'Gabe') {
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

  function mockAdminApi(sidebarStatus: { enabled: boolean; canViewAdminDoToday?: boolean }) {
    adminRequest.mockImplementation(async (path) => {
      if (path === 'access') return { authorized: true, coaches: [{ key: 'gabe', first: 'Gabe' }] } as never;
      if (path === 'admin-sidebar/status') return sidebarStatus as never;
      if (path === 'admin-declutter/status') return { enabled: false } as never;
      if (path === 'attendance-trends/status') return { enabled: true } as never;
      if (path === 'feature-flags/status') return { enabled: true } as never;
      if (path === 'trials-waitlist/status') return { enabled: true } as never;
      if (path === 'birthdays/status') return { enabled: true } as never;
      if (path === 'contacts/status') return { enabled: true } as never;
      if (path === 'classes?view=summary') return [sampleClass] as never;
      if (path === 'classes?view=rosters') return [sampleClass] as never;
      if (path === 'square') return { ID_01: sampleClass.square } as never;
      if (path === 'billing') return sampleBilling as never;
      return [] as never;
    });
  }

  it('keeps the old top nav and Admin menu when MIMA_ADMIN_SIDEBAR is OFF', async () => {
    setupSession('gabe', 'Gabe');
    mockAdminApi({ enabled: false, canViewAdminDoToday: true });

    await act(async () => render(<AdminApp coachToken="coach-session" adminToken={null} onClose={vi.fn()} />, host));
    await vi.waitFor(() => expect(dialog()?.querySelector('.mima-admin-nav')).not.toBeNull());

    expect(dialog()?.querySelector('[data-testid="admin-sidebar"]')).toBeNull();
    expect(dialog()?.querySelector('[data-testid="admin-sidebar-toggle"]')).toBeNull();
    expect(dialog()?.querySelector('.mima-admin--sidebar')).toBeNull();

    const menuBtn = Array.from(dialog()!.querySelectorAll<HTMLButtonElement>('.mima-admin-nav button')).find(
      (btn) => btn.textContent === 'Admin menu',
    );
    expect(menuBtn).toBeTruthy();
    await act(async () => menuBtn!.click());
    expect(dialog()?.querySelector('#admin-menu-heading')?.textContent).toBe('Admin menu') // v1.14.64: "Admin" everywhere;
  });

  it('renders the left sidebar shell when MIMA_ADMIN_SIDEBAR is ON, navigates screens, and supports portrait drawer toggle', async () => {
    setupSession('renee', 'Renee');
    mockAdminApi({ enabled: true, canViewAdminDoToday: true });
    const onClose = vi.fn();

    await act(async () => render(<AdminApp coachToken="coach-session" adminToken={null} onClose={onClose} />, host));
    await vi.waitFor(() => expect(dialog()?.querySelector('[data-testid="admin-sidebar"]')).not.toBeNull());

    // Old top tab bar is replaced; Back to Attendance and Coach Mode badge remain.
    expect(dialog()?.querySelector('.mima-admin-nav')).toBeNull();
    expect(dialog()?.querySelector('[data-testid="admin-back-to-attendance"]')).not.toBeNull();
    expect(dialog()?.querySelector('[data-testid="admin-coach-badge"]')).not.toBeNull();
    expect(dialog()?.querySelector('[data-testid="admin-sidebar-main"]')).not.toBeNull();
    expect(dialog()?.querySelector('[data-sidebar-node="admin-do-today"]')).toBeNull(); // v1.14.43 (CALAHR D): hidden until it is built

    // Navigate via Memberships -> Billing by student.
    const membershipsToggle = dialog()!.querySelector<HTMLButtonElement>('button[data-sidebar-node="memberships-group"]')!;
    await act(async () => membershipsToggle.click());
    const billingBtn = dialog()!.querySelector<HTMLButtonElement>('button[data-sidebar-destination="billing"]')!;
    await act(async () => billingBtn.click());
    await vi.waitFor(() => expect(dialog()?.textContent).toContain('$125.00 / month'));

    // Portrait drawer toggle opens and Escape closes the drawer without closing Admin.
    const drawerToggle = dialog()!.querySelector<HTMLButtonElement>('[data-testid="admin-sidebar-toggle"]')!;
    expect(drawerToggle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => drawerToggle.click());
    expect(drawerToggle.getAttribute('aria-expanded')).toBe('true');
    expect(dialog()?.querySelector('[data-testid="admin-sidebar-backdrop"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(drawerToggle.getAttribute('aria-expanded')).toBe('false');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('hides Admin do today inside AdminApp when the server/rule denies Admin-do-today visibility', async () => {
    setupSession('milo', 'Milo');
    mockAdminApi({ enabled: true, canViewAdminDoToday: false });

    await act(async () => render(<AdminApp coachToken="coach-session" adminToken={null} onClose={vi.fn()} />, host));
    await vi.waitFor(() => expect(dialog()?.querySelector('[data-testid="admin-sidebar"]')).not.toBeNull());

    expect(dialog()?.querySelector('[data-sidebar-node="inbox"]')).not.toBeNull();
    expect(dialog()?.querySelector('[data-sidebar-node="prospects-do-today"]')).not.toBeNull();
    expect(dialog()?.querySelector('[data-sidebar-node="members-do-today"]')).not.toBeNull();
    expect(dialog()?.querySelector('[data-sidebar-node="admin-do-today"]')).toBeNull();
  });
});
