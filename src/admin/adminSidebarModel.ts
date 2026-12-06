import { adminDestinations, type AdminDestination } from './AdminMenu';
import type { AdminDestinationItem } from './adminMenuGroups';
import {
  defaultAdminSidebarBadgeProvider,
  normalizeBadgeCount,
  type AdminSidebarBadgeCounts,
  type AdminSidebarBadgeProvider,
} from './adminSidebarBadges';

/** Direct web link to Quo until the in-app Inbox ships in P3. */
export const QUO_INBOX_URL = 'https://my.quo.com/';

/** Gabe's design rule (Nov 22, 2026): no sidebar list shows more than 7 options. */
export const MAX_SIDEBAR_OPTIONS_PER_LIST = 7;

export type AdminSidebarBadgeTone = 'accent' | 'neutral';

export interface AdminSidebarGroupNode {
  kind: 'group';
  id: string;
  label: string;
  badgeCount: number;
  alwaysShowBadge: boolean;
  badgeTone: AdminSidebarBadgeTone;
  defaultExpanded: boolean;
  children: AdminSidebarNode[];
}

export interface AdminSidebarDestinationNode {
  kind: 'destination';
  id: string;
  destination: AdminDestination;
  label: string;
  detail: string;
  badgeKey: string;
  badgeCount: number;
  alwaysShowBadge: boolean;
}

export interface AdminSidebarExternalLinkNode {
  kind: 'external-link';
  id: string;
  label: string;
  href: string;
  badgeKey: string;
  badgeCount: number;
  alwaysShowBadge: boolean;
}

export interface AdminSidebarComingSoonNode {
  kind: 'coming-soon';
  id: string;
  label: string;
  note: string;
  badgeKey: string;
  badgeCount: number;
  alwaysShowBadge: boolean;
}

export type AdminSidebarNode =
  | AdminSidebarGroupNode
  | AdminSidebarDestinationNode
  | AdminSidebarExternalLinkNode
  | AdminSidebarComingSoonNode;

export interface AdminSidebarTreeOptions {
  /** Server-enforced Admin/Office access rule (Gabe and Renee). Controls "Admin do today". */
  canViewAdminDoToday: boolean;
  /** v1.14.43: show the greyed "Admin do today (Coming soon)" row (off: hidden until it is built). */
  showAdminDoTodayPlaceholder?: boolean;
  /** v1.14.47 (CALAHR round 2, item 3): show the greyed "Send mass SMS (Coming soon)" row (off: hidden until it is built). */
  showMassSmsPlaceholder?: boolean;
  trendsEnabled?: boolean;
  contactsEnabled?: boolean;
  flagsViewEnabled?: boolean;
  waitlistEnabled?: boolean;
  birthdaysEnabled?: boolean;
  officeEnabled?: boolean;
  /** v1.14.52 (CALAHR round 4, item 4): false = hide Data Health, Settings & feature flags and Feature flags (only Gabe sees them). */
  developerPagesVisible?: boolean;
  /** Feature flag MIMA_DO_TODAY: wires Prospects do today and Members do today as live screens. */
  doTodayEnabled?: boolean;
  /** Feature flag MIMA_CONTACT_LIST: wires top-level item 5 as "Group texts (preview)" (read-only). */
  groupTextsEnabled?: boolean;
  /** Flag MIMA_OFFICE_INBOX (off by default): Inbox opens the in-app Office Inbox instead of Quo. */
  officeInboxEnabled?: boolean;
  /** Flag MIMA_ADMIN_TWO_PANE (TEST on, LIVE off): adds two-pane Work Items and Office Inbox screens. */
  twoPaneEnabled?: boolean;
  /** Feature flag MIMA_ADMIN_SIDEBAR_NESTED (TEST on, LIVE off): Renee's daily order (<= 6-7 top-level items) with nested More. */
  nestedEnabled?: boolean;
  /**
   * v1.14.102 (CALAHR on TEST 1.14.95, item 14: "Actions needed" 0 while the bell and Admin menu said 29): the ONE open-items count
   * (src/state/openItems.ts, the bell's number). When given, an "Open items" row with that number leads Actions needed (nested: the
   * Messages group), it opens the bell's panel, and Actions needed shows that same total. Omitted until every source has loaded.
   */
  openItems?: { count: number } | null;
  badgeProvider?: AdminSidebarBadgeProvider;
  /** Defaults to adminDestinations; override in tests to verify unmapped keys land under More. */
  destinations?: readonly AdminDestinationItem[];
  quoUrl?: string;
}

export interface SidebarListViolation {
  parentId: string;
  parentLabel: string;
  count: number;
  limit: number;
}

const ENROLLMENT_KEYS: readonly string[] = [
  'classes',
  'enrollments-by-day',
  'trials-waitlist',
  'pause-returns',
  'enrollments',
];

const MEMBERSHIP_KEYS: readonly string[] = [
  'overview',
  'billing',
  'billing-gaps',
  'rate-card',
  'store-catalog',
];

const STUDENT_KEYS: readonly string[] = [
  'families',
  'students',
  'guardians',
  'contacts',
];

const MORE_SUBGROUPS: readonly { id: string; label: string; keys: readonly string[] }[] = [
  {
    id: 'more-attendance',
    label: 'Attendance',
    keys: ['attendance', 'attendance-trends'],
  },
  {
    id: 'more-studio',
    label: 'Studio & Admin settings',
    keys: ['office', 'birthdays'],
  },
  {
    id: 'more-setup',
    // v1.14.43 (CALAHR 23 Nov D): the developer pages sit last, in their own "Developer" group
    label: 'Developer',
    keys: ['data-health', 'settings', 'feature-flags'],
  },
];

function badgeFor(counts: AdminSidebarBadgeCounts, key: string): number {
  return normalizeBadgeCount((counts as Record<string, number | undefined>)[key]);
}

function sumBadges(children: readonly AdminSidebarNode[]): number {
  let total = 0;
  for (const child of children) total += child.badgeCount;
  return total;
}

/** v1.14.52 (CALAHR round 4, item 4): the developer pages, shown only to Gabe. */
export const DEVELOPER_PAGES: ReadonlySet<string> = new Set(['data-health', 'settings', 'feature-flags']);

function isDestinationVisible(key: string, opts: AdminSidebarTreeOptions): boolean {
  if (key === 'attendance-trends' && opts.trendsEnabled !== true) return false;
  if (key === 'contacts' && opts.contactsEnabled !== true) return false;
  if (key === 'feature-flags' && opts.flagsViewEnabled !== true) return false;
  if (key === 'trials-waitlist' && opts.waitlistEnabled !== true) return false;
  if (key === 'birthdays' && opts.birthdaysEnabled !== true) return false;
  if (key === 'office' && opts.officeEnabled !== true) return false;
  if (opts.developerPagesVisible === false && DEVELOPER_PAGES.has(key)) return false;
  return true;
}

function makeDestinationNode(item: AdminDestinationItem, counts: AdminSidebarBadgeCounts): AdminSidebarDestinationNode {
  return {
    kind: 'destination',
    id: `dest-${item.key}`,
    destination: item.key as AdminDestination,
    label: item.label,
    detail: item.detail,
    badgeKey: item.key,
    badgeCount: badgeFor(counts, item.key),
    alwaysShowBadge: false,
  };
}

function makeGroup(
  id: string,
  label: string,
  children: AdminSidebarNode[],
  opts: { defaultExpanded?: boolean; alwaysShowBadge?: boolean; badgeTone?: AdminSidebarBadgeTone; badgeCount?: number } = {},
): AdminSidebarGroupNode {
  return {
    kind: 'group',
    id,
    label,
    badgeCount: opts.badgeCount ?? sumBadges(children),
    alwaysShowBadge: opts.alwaysShowBadge === true,
    badgeTone: opts.badgeTone ?? 'neutral',
    defaultExpanded: opts.defaultExpanded === true,
    children,
  };
}

/** v1.14.102 (item 14): the bell's open items, as a row that opens the bell's panel (same number, same list). */
function openItemsNode(count: number): AdminSidebarNode {
  return {
    kind: 'destination',
    id: 'open-items',
    destination: 'open-items',
    label: 'Open items',
    detail: 'The same list and number as the bell: Messages, Check-ins, Clock & reminders',
    badgeKey: 'open-items',
    badgeCount: count,
    alwaysShowBadge: true,
  };
}

/**
 * Builds Gabe's approved left-sidebar navigation tree for the merged Admin/Office area.
 *
 * Top-level order (6 items <= 7):
 * 1. Actions needed (colored badge total; nested: Inbox (opens Quo), Prospects do today, Members do today, Admin do today [Gabe/Renee only])
 * 2. Enrollments
 * 3. Memberships
 * 4. Students
 * 5. Send mass SMS
 * 6. More (all remaining Admin screens, nested so every list stays <= 7)
 *
 * Badges roll up bottom-up from visible items only.
 */
export function buildAdminSidebarTree(options: AdminSidebarTreeOptions): AdminSidebarNode[] {
  const counts = (options.badgeProvider ?? defaultAdminSidebarBadgeProvider).getCounts();
  const sourceDestinations = options.destinations ?? adminDestinations;
  const visible = sourceDestinations.filter((item) => isDestinationVisible(item.key, options));
  const byKey = new Map<string, AdminDestinationItem>();
  for (const item of visible) {
    if (!byKey.has(item.key)) byKey.set(item.key, item);
  }

  const assigned = new Set<string>();
  const pickKeys = (keys: readonly string[]): AdminSidebarDestinationNode[] => {
    const out: AdminSidebarDestinationNode[] = [];
    for (const key of keys) {
      const match = byKey.get(key);
      if (match) {
        assigned.add(key);
        out.push(makeDestinationNode(match, counts));
      }
    }
    return out;
  };

  if (options.nestedEnabled === true) {
    return buildNestedAdminSidebarTree(options, counts, visible, assigned, pickKeys);
  }

  // 1. Actions needed (first; Inbox is first nested item per Gabe's 10:40 PM rule)
  const doTodayOn = options.doTodayEnabled === true;
  const actionsChildren: AdminSidebarNode[] = [
    ...(options.openItems ? [openItemsNode(options.openItems.count)] : []),
    options.officeInboxEnabled
      ? {
          kind: 'destination',
          id: 'inbox',
          destination: 'office-inbox',
          label: 'Inbox',
          detail: 'Messages and Admin actions',
          badgeKey: 'inbox',
          badgeCount: badgeFor(counts, 'inbox'),
          alwaysShowBadge: true,
        }
      : {
          kind: 'external-link',
          id: 'inbox',
          label: 'Inbox (opens Quo)',
          href: options.quoUrl ?? QUO_INBOX_URL,
          badgeKey: 'inbox',
          badgeCount: badgeFor(counts, 'inbox'),
          alwaysShowBadge: true,
        },
    doTodayOn
      ? {
          kind: 'destination',
          id: 'prospects-do-today',
          destination: 'prospects-do-today',
          label: 'Prospects do today',
          detail: 'Relevance-ranked prospect follow-ups, suggested replies and conversation history',
          badgeKey: 'prospects-do-today',
          badgeCount: badgeFor(counts, 'prospects-do-today'),
          alwaysShowBadge: true,
        }
      : {
          kind: 'coming-soon',
          id: 'prospects-do-today',
          label: 'Prospects do today',
          note: 'Coming soon',
          badgeKey: 'prospects-do-today',
          badgeCount: badgeFor(counts, 'prospects-do-today'),
          alwaysShowBadge: true,
        },
    doTodayOn
      ? {
          kind: 'destination',
          id: 'members-do-today',
          destination: 'members-do-today',
          label: 'Members do today',
          detail: 'Relevance-ranked member follow-ups, suggested replies and conversation history',
          badgeKey: 'members-do-today',
          badgeCount: badgeFor(counts, 'members-do-today'),
          alwaysShowBadge: true,
        }
      : {
          kind: 'coming-soon',
          id: 'members-do-today',
          label: 'Members do today',
          note: 'Coming soon',
          badgeKey: 'members-do-today',
          badgeCount: badgeFor(counts, 'members-do-today'),
          alwaysShowBadge: true,
        },
  ];

  // v1.14.43 (CALAHR 23 Nov D): "Admin do today (Coming soon)" is hidden until it is built (Gabe: no dead ends in the menu).
  if (options.canViewAdminDoToday && options.showAdminDoTodayPlaceholder === true) {
    actionsChildren.push({
      kind: 'coming-soon',
      id: 'admin-do-today',
      label: 'Admin do today',
      note: 'Coming soon',
      badgeKey: 'admin-do-today',
      badgeCount: badgeFor(counts, 'admin-do-today'),
      alwaysShowBadge: true,
    });
  }
  if (options.twoPaneEnabled === true) {
    actionsChildren.push(
      {
        kind: 'destination',
        id: 'work-items',
        destination: 'work-items',
        label: 'Work Items',
        detail: 'Two-pane Work Items with Action Plan, Convo With AI, and Comms',
        badgeKey: 'work-items',
        badgeCount: badgeFor(counts, 'work-items'),
        alwaysShowBadge: false,
      },
      {
        kind: 'destination',
        id: 'office-inbox-two-pane',
        destination: 'office-inbox-two-pane',
        label: 'Admin Inbox (two-pane)',
        detail: 'Two-pane Admin Inbox threads linked to Work Item Action Plans',
        badgeKey: 'office-inbox-two-pane',
        badgeCount: badgeFor(counts, 'office-inbox-two-pane'),
        alwaysShowBadge: false,
      },
    );
  }

  // v1.14.102 (item 14): with the open-items count known, Actions needed shows the bell's number (the Do today follow-ups and the
  // Inbox's own unread number stay on their rows: lists, not added on top, so the two numbers never disagree again)
  const actionsGroup = makeGroup('actions-needed', 'Actions needed', actionsChildren, {
    defaultExpanded: true,
    alwaysShowBadge: true,
    badgeTone: 'accent',
    ...(options.openItems ? { badgeCount: options.openItems.count } : {}),
  });

  // 2. Enrollments, 3. Memberships, 4. Students
  const enrollmentsChildren = pickKeys(ENROLLMENT_KEYS);
  const membershipsChildren = pickKeys(MEMBERSHIP_KEYS);
  const studentsChildren = pickKeys(STUDENT_KEYS);

  // 5. Send mass SMS (not built yet -> greyed with Coming soon)
  const sendMassSms: AdminSidebarComingSoonNode = {
    kind: 'coming-soon',
    id: 'send-mass-sms',
    label: 'Send mass SMS',
    note: 'Coming soon',
    badgeKey: 'send-mass-sms',
    badgeCount: badgeFor(counts, 'send-mass-sms'),
    alwaysShowBadge: false,
  };

  // 6. More (everything else currently in Admin menu, nested so every list stays <= 7)
  const moreChildren: AdminSidebarNode[] = [];
  for (const sub of MORE_SUBGROUPS) {
    const items = pickKeys(sub.keys);
    if (items.length > 0) {
      moreChildren.push(makeGroup(sub.id, sub.label, items));
    }
  }

  // Catch-all for any future unmapped destinations so no screen can ever disappear,
  // nested in chunks <= MAX_SIDEBAR_OPTIONS_PER_LIST to preserve the <= 7 invariant.
  const extras = visible.filter((item) => !assigned.has(item.key)).map((item) => makeDestinationNode(item, counts));
  if (extras.length > 0) {
    if (extras.length <= MAX_SIDEBAR_OPTIONS_PER_LIST) {
      moreChildren.push(makeGroup('more-other', 'Other screens', extras));
    } else {
      const chunks: AdminSidebarNode[] = [];
      for (let i = 0; i < extras.length; i += MAX_SIDEBAR_OPTIONS_PER_LIST) {
        const page = Math.floor(i / MAX_SIDEBAR_OPTIONS_PER_LIST) + 1;
        chunks.push(makeGroup(`more-other-${page}`, `Other screens (${page})`, extras.slice(i, i + MAX_SIDEBAR_OPTIONS_PER_LIST)));
      }
      moreChildren.push(makeGroup('more-other', 'Other screens', chunks));
    }
  }

  const topLevel: AdminSidebarNode[] = [actionsGroup];
  if (enrollmentsChildren.length > 0) topLevel.push(makeGroup('enrollments-group', 'Enrollments', enrollmentsChildren));
  if (membershipsChildren.length > 0) topLevel.push(makeGroup('memberships-group', 'Memberships', membershipsChildren));
  if (studentsChildren.length > 0) topLevel.push(makeGroup('students-group', 'Students', studentsChildren));
  if (options.groupTextsEnabled === true) {
    topLevel.push({
      kind: 'destination',
      id: 'group-texts',
      destination: 'group-texts',
      label: 'Group texts (preview)',
      detail: 'Build a recipient list and preview a group text (read only)',
      badgeKey: 'group-texts',
      badgeCount: badgeFor(counts, 'group-texts'),
      alwaysShowBadge: false,
    });
  } else if (options.showMassSmsPlaceholder === true) {
    topLevel.push(sendMassSms);
  }
  if (moreChildren.length > 0) topLevel.push(makeGroup('more', 'More', moreChildren));

  return topLevel;
}

/**
 * A3 & A6.4 row P1 (MIMA_ADMIN_SIDEBAR_NESTED):
 * Renee's daily order first (<= 6-7 top-level items for both Gabe and Renee),
 * with everything else nested under an in-sidebar "More" group whose badge
 * bubbles up the sum of all visible badges inside More.
 *
 * Top-level order (6 items <= 7):
 * 1. Enrollments
 * 2. Members do today
 * 3. Prospects do today
 * 4. Memberships & billing
 * 5. Group texts & messages (or Messages when Group texts is off)
 * 6. More (Students & families, Attendance, Studio & Admin settings, Developer [Gabe only], Other screens)
 */
function buildNestedAdminSidebarTree(
  options: AdminSidebarTreeOptions,
  counts: AdminSidebarBadgeCounts,
  visible: readonly AdminDestinationItem[],
  assigned: Set<string>,
  pickKeys: (keys: readonly string[]) => AdminSidebarDestinationNode[],
): AdminSidebarNode[] {
  const doTodayOn = options.doTodayEnabled === true;

  // 1. Enrollments (Renee's #1 daily screen; starts expanded so Classes is immediately visible)
  const enrollmentsChildren = pickKeys(ENROLLMENT_KEYS);

  // 2. Members do today & 3. Prospects do today (one-tap daily rows)
  const membersDoTodayNode: AdminSidebarNode = doTodayOn
    ? {
        kind: 'destination',
        id: 'members-do-today',
        destination: 'members-do-today',
        label: 'Members do today',
        detail: 'Relevance-ranked member follow-ups, suggested replies and conversation history',
        badgeKey: 'members-do-today',
        badgeCount: badgeFor(counts, 'members-do-today'),
        alwaysShowBadge: false,
      }
    : {
        kind: 'coming-soon',
        id: 'members-do-today',
        label: 'Members do today',
        note: 'Coming soon',
        badgeKey: 'members-do-today',
        badgeCount: badgeFor(counts, 'members-do-today'),
        alwaysShowBadge: false,
      };

  const prospectsDoTodayNode: AdminSidebarNode = doTodayOn
    ? {
        kind: 'destination',
        id: 'prospects-do-today',
        destination: 'prospects-do-today',
        label: 'Prospects do today',
        detail: 'Relevance-ranked prospect follow-ups, suggested replies and conversation history',
        badgeKey: 'prospects-do-today',
        badgeCount: badgeFor(counts, 'prospects-do-today'),
        alwaysShowBadge: false,
      }
    : {
        kind: 'coming-soon',
        id: 'prospects-do-today',
        label: 'Prospects do today',
        note: 'Coming soon',
        badgeKey: 'prospects-do-today',
        badgeCount: badgeFor(counts, 'prospects-do-today'),
        alwaysShowBadge: false,
      };

  // 4. Memberships & billing
  const membershipsChildren = pickKeys(MEMBERSHIP_KEYS);

  // 5. Group texts & messages (Group texts + Inbox)
  const messagesChildren: AdminSidebarNode[] = options.openItems ? [openItemsNode(options.openItems.count)] : []; // v1.14.102 (item 14)
  if (options.groupTextsEnabled === true) {
    messagesChildren.push({
      kind: 'destination',
      id: 'group-texts',
      destination: 'group-texts',
      label: 'Group texts (preview)',
      detail: 'Build a recipient list and preview a group text (read only)',
      badgeKey: 'group-texts',
      badgeCount: badgeFor(counts, 'group-texts'),
      alwaysShowBadge: false,
    });
  } else if (options.showMassSmsPlaceholder === true) {
    messagesChildren.push({
      kind: 'coming-soon',
      id: 'send-mass-sms',
      label: 'Send mass SMS',
      note: 'Coming soon',
      badgeKey: 'send-mass-sms',
      badgeCount: badgeFor(counts, 'send-mass-sms'),
      alwaysShowBadge: false,
    });
  }
  messagesChildren.push(
    options.officeInboxEnabled
      ? {
          kind: 'destination',
          id: 'inbox',
          destination: 'office-inbox',
          label: 'Inbox',
          detail: 'Messages and Admin actions',
          badgeKey: 'inbox',
          badgeCount: badgeFor(counts, 'inbox'),
          alwaysShowBadge: false,
        }
      : {
          kind: 'external-link',
          id: 'inbox',
          label: 'Inbox (opens Quo)',
          href: options.quoUrl ?? QUO_INBOX_URL,
          badgeKey: 'inbox',
          badgeCount: badgeFor(counts, 'inbox'),
          alwaysShowBadge: false,
        },
  );

  if (options.twoPaneEnabled === true) {
    messagesChildren.push(
      {
        kind: 'destination',
        id: 'work-items',
        destination: 'work-items',
        label: 'Work Items',
        detail: 'Two-pane Work Items with Action Plan, Convo With AI, and Comms',
        badgeKey: 'work-items',
        badgeCount: badgeFor(counts, 'work-items'),
        alwaysShowBadge: false,
      },
      {
        kind: 'destination',
        id: 'office-inbox-two-pane',
        destination: 'office-inbox-two-pane',
        label: 'Admin Inbox (two-pane)',
        detail: 'Two-pane Admin Inbox threads linked to Work Item Action Plans',
        badgeKey: 'office-inbox-two-pane',
        badgeCount: badgeFor(counts, 'office-inbox-two-pane'),
        alwaysShowBadge: false,
      },
    );
  }

  // 6. More (everything else, grouped so every list stays <= 7; badges bubble up to More)
  const moreChildren: AdminSidebarNode[] = [];
  const studentItems = pickKeys(STUDENT_KEYS);
  if (studentItems.length > 0) {
    moreChildren.push(makeGroup('more-students', 'Students & families', studentItems));
  }
  for (const sub of MORE_SUBGROUPS) {
    const items: AdminSidebarNode[] = pickKeys(sub.keys);
    if (sub.id === 'more-studio' && options.canViewAdminDoToday && options.showAdminDoTodayPlaceholder === true) {
      items.push({
        kind: 'coming-soon',
        id: 'admin-do-today',
        label: 'Admin do today',
        note: 'Coming soon',
        badgeKey: 'admin-do-today',
        badgeCount: badgeFor(counts, 'admin-do-today'),
        alwaysShowBadge: false,
      });
    }
    if (items.length > 0) {
      moreChildren.push(makeGroup(sub.id, sub.label, items));
    }
  }

  const extras = visible.filter((item) => !assigned.has(item.key)).map((item) => makeDestinationNode(item, counts));
  if (extras.length > 0) {
    if (extras.length <= MAX_SIDEBAR_OPTIONS_PER_LIST) {
      moreChildren.push(makeGroup('more-other', 'Other screens', extras));
    } else {
      const chunks: AdminSidebarNode[] = [];
      for (let i = 0; i < extras.length; i += MAX_SIDEBAR_OPTIONS_PER_LIST) {
        const page = Math.floor(i / MAX_SIDEBAR_OPTIONS_PER_LIST) + 1;
        chunks.push(makeGroup(`more-other-${page}`, `Other screens (${page})`, extras.slice(i, i + MAX_SIDEBAR_OPTIONS_PER_LIST)));
      }
      moreChildren.push(makeGroup('more-other', 'Other screens', chunks));
    }
  }

  const topLevel: AdminSidebarNode[] = [];
  if (enrollmentsChildren.length > 0) {
    topLevel.push(makeGroup('enrollments-group', 'Enrollments', enrollmentsChildren, { defaultExpanded: true }));
  }
  topLevel.push(membersDoTodayNode);
  topLevel.push(prospectsDoTodayNode);
  if (membershipsChildren.length > 0) {
    topLevel.push(makeGroup('memberships-group', 'Memberships & billing', membershipsChildren));
  }
  topLevel.push(
    makeGroup(
      'messages-group',
      options.groupTextsEnabled === true ? 'Group texts & messages' : 'Messages',
      messagesChildren,
    ),
  );
  if (moreChildren.length > 0) {
    topLevel.push(makeGroup('more', 'More', moreChildren));
  }

  return topLevel;
}

/**
 * Returns the IDs of all ancestor groups containing the active destination so the
 * sidebar can reveal the active screen automatically.
 */
export function findActiveGroupIds(
  nodes: readonly AdminSidebarNode[],
  activeDestination: AdminDestination | 'menu',
): string[] {
  if (activeDestination === 'menu') return [];
  for (const node of nodes) {
    if (node.kind === 'destination' && node.destination === activeDestination) return [];
    if (node.kind === 'group') {
      const direct = node.children.some(
        (child) => child.kind === 'destination' && child.destination === activeDestination,
      );
      if (direct) return [node.id];
      const nested = findActiveGroupIds(node.children, activeDestination);
      if (nested.length > 0) return [node.id, ...nested];
    }
  }
  return [];
}

/**
 * Verifies Gabe's nesting rule: neither the top-level list nor any nested list may
 * contain more than `limit` (default 7) options.
 */
export function validateSidebarNestingLimit(
  nodes: readonly AdminSidebarNode[],
  limit = MAX_SIDEBAR_OPTIONS_PER_LIST,
): SidebarListViolation[] {
  const violations: SidebarListViolation[] = [];
  if (nodes.length > limit) {
    violations.push({ parentId: 'root', parentLabel: 'Top-level sidebar', count: nodes.length, limit });
  }
  function walk(list: readonly AdminSidebarNode[]) {
    for (const node of list) {
      if (node.kind === 'group') {
        if (node.children.length > limit) {
          violations.push({ parentId: node.id, parentLabel: node.label, count: node.children.length, limit });
        }
        walk(node.children);
      }
    }
  }
  walk(nodes);
  return violations;
}

/** Collects every AdminDestination reachable anywhere in the sidebar tree. */
export function collectReachableDestinations(nodes: readonly AdminSidebarNode[]): AdminDestination[] {
  const result: AdminDestination[] = [];
  function walk(list: readonly AdminSidebarNode[]) {
    for (const node of list) {
      if (node.kind === 'destination') result.push(node.destination);
      else if (node.kind === 'group') walk(node.children);
    }
  }
  walk(nodes);
  return result;
}
