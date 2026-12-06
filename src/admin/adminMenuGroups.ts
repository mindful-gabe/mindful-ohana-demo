export type AdminMenuGroupId = 'today' | 'students-families' | 'classes-attendance' | 'billing' | 'setup-health' | 'more';

export interface AdminDestinationItem {
  key: string;
  label: string;
  detail: string;
}

export interface AdminMenuGroupDef {
  id: Exclude<AdminMenuGroupId, 'more'>;
  title: string;
  summary: string;
  collapsedByDefault: boolean;
  keys: readonly string[];
}

export interface AdminMenuGroup {
  id: AdminMenuGroupId;
  title: string;
  summary: string;
  collapsedByDefault: boolean;
  items: AdminDestinationItem[];
}

/**
 * Canonical decluttered Admin grouping.
 * - Everyday work comes first (4 primary group tiles + 1 collapsed Setup & health section = max 5 top-level items).
 * - Includes reserved keys ('contacts', plus future Office-merged keys) so upcoming screens land in the right group automatically.
 * - Any unknown key automatically falls into the "More" group so new destinations can never disappear.
 */
export const ADMIN_MENU_GROUPS: readonly AdminMenuGroupDef[] = [
  {
    id: 'today',
    title: 'Today',
    summary: 'Day rosters, sign-in sheets, pause returns and daily follow-ups',
    collapsedByDefault: false,
    keys: [
      'home',
      'enrollments-by-day',
      'followups',
      'today',
      'pipeline',
      'requests',
      'checkins',
      'lostfound',
      'pause-returns',
      'trials-waitlist',
      'birthdays',
    ],
  },
  {
    id: 'students-families',
    title: 'Students & families',
    summary: 'Student directory, guardians, contacts and enrollments',
    collapsedByDefault: false,
    keys: [
      'families',
      'students',
      'guardians',
      'contacts',
      'enrollments',
      'walkins',
      'suggestions',
    ],
  },
  {
    id: 'classes-attendance',
    title: 'Classes & attendance',
    summary: 'Class spots, attendance reports and four-week trends',
    collapsedByDefault: false,
    keys: [
      'classes',
      'attendance',
      'attendance-trends',
      'upcoming',
    ],
  },
  {
    id: 'billing',
    title: 'Billing',
    summary: 'Overview, student plans, billing gaps, rates and store catalog',
    collapsedByDefault: false,
    keys: [
      'overview',
      'billing',
      'billing-gaps',
      'memberships',
      'rate-card',
      'store-catalog',
    ],
  },
  {
    id: 'setup-health',
    title: 'Setup & health',
    summary: 'Data health checks, feature flags and studio setup',
    collapsedByDefault: true,
    keys: [
      'office', // v1.14.36 (Claude Code, item 8): Office & settings (PINs, pay, messages setup) inside Admin, MIMA_ADMIN_OFFICE
      'feature-flags',
      'data-health',
      'settings',
      'pins',
      'pay',
      'msgsetup',
    ],
  },
];

export const MORE_GROUP_META = {
  id: 'more' as const,
  title: 'More',
  summary: 'Additional Admin screens',
  collapsedByDefault: true,
};

function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function visibleAdminDestinations(
  destinations: readonly AdminDestinationItem[],
  trendsEnabled = false,
): AdminDestinationItem[] {
  return destinations.filter(({ key }) => key !== 'attendance-trends' || trendsEnabled);
}

/**
 * Partition destinations into ordered groups.
 * - Preserves each group's curated key order.
 * - Drops empty groups so the UI never shows dead tiles.
 * - Places any unrecognized key into a trailing "More" group so nothing ever disappears.
 */
export function groupAdminDestinations(
  destinations: readonly AdminDestinationItem[],
  opts: { trendsEnabled?: boolean } = {},
): AdminMenuGroup[] {
  const visible = visibleAdminDestinations(destinations, opts.trendsEnabled === true);
  const byKey = new Map<string, AdminDestinationItem>();
  for (const item of visible) {
    if (!byKey.has(item.key)) byKey.set(item.key, item);
  }

  const assigned = new Set<string>();
  const groups: AdminMenuGroup[] = [];

  for (const def of ADMIN_MENU_GROUPS) {
    const items: AdminDestinationItem[] = [];
    for (const key of def.keys) {
      const match = byKey.get(key);
      if (match) {
        items.push(match);
        assigned.add(key);
      }
    }
    if (items.length > 0) {
      groups.push({
        id: def.id,
        title: def.title,
        summary: def.summary,
        collapsedByDefault: def.collapsedByDefault,
        items,
      });
    }
  }

  const extra = visible.filter((item) => !assigned.has(item.key));
  if (extra.length > 0) {
    groups.push({
      id: MORE_GROUP_META.id,
      title: MORE_GROUP_META.title,
      summary: MORE_GROUP_META.summary,
      collapsedByDefault: MORE_GROUP_META.collapsedByDefault,
      items: extra,
    });
  }

  return groups;
}

export interface AdminDestinationMatch {
  item: AdminDestinationItem;
  groupTitle: string;
  groupId: AdminMenuGroupId;
}

/**
 * Filter grouped destinations by a free-text query matching screen label, detail, key, or group title.
 */
export function filterAdminDestinations(
  groups: readonly AdminMenuGroup[],
  query: string,
): AdminDestinationMatch[] {
  const trimmed = normalizeText(query.trim());
  if (!trimmed) return [];
  const terms = trimmed.split(/\s+/).filter(Boolean);
  const matches: AdminDestinationMatch[] = [];
  for (const group of groups) {
    for (const item of group.items) {
      const haystack = normalizeText(`${item.label} ${item.detail} ${item.key} ${group.title}`);
      if (terms.every((term) => haystack.includes(term))) {
        matches.push({ item, groupTitle: group.title, groupId: group.id });
      }
    }
  }
  return matches;
}
