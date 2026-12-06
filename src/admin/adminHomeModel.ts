import { addDays } from '../domain/dates';
import { RETENTION_RULES } from '../domain/retention';
import type { OfficeStatus } from '../api';
import type { AdminDestination } from './AdminMenu';
import type { AdminDestinationItem } from './adminMenuGroups';
import type { BillingGapsReport } from './billingGapsTypes';
import type { EnrollmentDirectoryRow } from './enrollmentDirectoryTypes';
import type { OfficeTab } from '../state/office';

export type AdminHomeSectionId =
  | 'today'
  | 'students-families'
  | 'classes-attendance'
  | 'billing'
  | 'pay-hours'
  | 'setup-health'
  | 'more';

export type DirectOfficeDestination =
  | 'office-leads'
  | 'office-followups'
  | 'office-pipeline'
  | 'office-requests'
  | 'office-checkins'
  | 'office-lostfound'
  | 'office-memberships'
  | 'office-walkins'
  | 'office-suggestions'
  | 'office-msgsetup'
  | 'office-upcoming'
  | 'office-pins'
  | 'office-pay';

export const DIRECT_OFFICE_TAB_MAP: Readonly<Record<DirectOfficeDestination, OfficeTab>> = {
  'office-leads': 'today',
  'office-followups': 'followups',
  'office-pipeline': 'pipeline',
  'office-requests': 'requests',
  'office-checkins': 'checkins',
  'office-lostfound': 'lostfound',
  'office-memberships': 'memberships',
  'office-walkins': 'walkins',
  'office-suggestions': 'suggestions',
  'office-msgsetup': 'msgsetup',
  'office-upcoming': 'upcoming',
  'office-pins': 'pins',
  'office-pay': 'pay',
};

export const DIRECT_OFFICE_META: Readonly<Record<DirectOfficeDestination, { label: string; detail: string; needsOfficeData: boolean }>> = {
  'office-leads': { label: 'Leads & daily log', detail: 'Trials, missed classes, Notes from Gabe and Airtable updates', needsOfficeData: true },
  'office-followups': { label: 'Follow-ups', detail: 'Overdue, due today and upcoming follow-up cadence', needsOfficeData: true },
  'office-pipeline': { label: 'Pipeline', detail: 'Prospect stages and lead source report', needsOfficeData: true },
  'office-requests': { label: 'Requests', detail: 'Member pause, cancel, switch and billing checklists', needsOfficeData: false },
  'office-checkins': { label: 'Check-ins', detail: 'Missed 2+ classes, dropping attendance and belt checks', needsOfficeData: false },
  'office-lostfound': { label: 'Lost & Found', detail: 'Unclaimed items, parent claims and status updates', needsOfficeData: false },
  'office-memberships': { label: 'Memberships (Families)', detail: 'Family-grouped memberships, rates and needs attention', needsOfficeData: false },
  'office-walkins': { label: 'Added by hand', detail: 'Unlinked attendance rows from the last 14 days', needsOfficeData: false },
  'office-suggestions': { label: 'Suggestions', detail: 'Coach enrollment and role suggestions to review', needsOfficeData: false },
  'office-msgsetup': { label: 'Messages setup', detail: 'Square class purchase links and uniform links for trial texts', needsOfficeData: false },
  'office-upcoming': { label: 'Upcoming attendance', detail: 'Three-week rolling attendance dry run and checks', needsOfficeData: false },
  'office-pins': { label: 'PINs & Coaches', detail: 'Shared PIN rotation and personal coach PINs', needsOfficeData: false },
  'office-pay': { label: 'Pay & hours', detail: 'Staff hours, shift fixes and hourly rates (second PIN required)', needsOfficeData: false },
};

export function isDirectOfficeDestination(key: string): key is DirectOfficeDestination {
  return Object.prototype.hasOwnProperty.call(DIRECT_OFFICE_TAB_MAP, key);
}

export interface AdminHomeSectionDef {
  id: Exclude<AdminHomeSectionId, 'more'>;
  title: string;
  summary: string;
  collapsedByDefault: boolean;
  requiresFreshPin?: boolean;
  keys: readonly string[];
}

export interface AdminHomeSection {
  id: AdminHomeSectionId;
  title: string;
  summary: string;
  collapsedByDefault: boolean;
  requiresFreshPin?: boolean;
  items: AdminDestinationItem[];
}

/**
 * Six-section Admin Home structure:
 * 1. Today
 * 2. Students & families
 * 3. Classes & attendance
 * 4. Billing
 * 5. Pay & hours (Gabe & Renee only, behind a second PIN confirmation)
 * 6. Setup & health (last and smaller, collapsed by default)
 * Plus automatic trailing "More" fallback for any unknown key.
 */
export const ADMIN_HOME_SECTIONS: readonly AdminHomeSectionDef[] = [
  {
    id: 'today',
    title: 'Today',
    summary: 'Day rosters, follow-ups, check-ins, trials, pause returns and birthdays',
    collapsedByDefault: false,
    keys: [
      'enrollments-by-day',
      'office-followups',
      'office-checkins',
      'office-pipeline',
      'office-leads',
      'office-requests',
      'office-lostfound',
      'pause-returns',
      'trials-waitlist',
      'birthdays',
      'office-upcoming',
      'prospects-do-today',
      'members-do-today',
      'work-items',
      'office-inbox-two-pane',
    ],
  },
  {
    id: 'students-families',
    title: 'Students & families',
    summary: 'Student directory, guardians, contacts, enrollments and walk-ins',
    collapsedByDefault: false,
    keys: [
      'families',
      'students',
      'guardians',
      'contacts',
      'enrollments',
      'office-walkins',
      'office-suggestions',
    ],
  },
  {
    id: 'classes-attendance',
    title: 'Classes & attendance',
    summary: 'Class spots, Square availability, attendance reports and trends',
    collapsedByDefault: false,
    keys: [
      'classes',
      'attendance',
      'attendance-trends',
    ],
  },
  {
    id: 'billing',
    title: 'Billing',
    summary: 'Overview, billing by student, billing gaps, memberships, rates and store',
    collapsedByDefault: false,
    keys: [
      'overview',
      'billing',
      'billing-gaps',
      'office-memberships',
      'rate-card',
      'store-catalog',
    ],
  },
  {
    id: 'pay-hours',
    title: 'Pay & hours',
    summary: 'Gabe & Renee only · second PIN required for staff hours and rates',
    collapsedByDefault: false,
    requiresFreshPin: true,
    keys: [
      'office-pay',
    ],
  },
  {
    id: 'setup-health',
    title: 'Setup & health',
    summary: 'Messages setup, coach PINs, feature flags and data health',
    collapsedByDefault: true,
    keys: [
      'office-msgsetup',
      'office-pins',
      'feature-flags',
      'settings',
      'data-health',
      'group-texts',
      'office-inbox',
    ],
  },
];

export const ADMIN_HOME_MORE_META = {
  id: 'more' as const,
  title: 'More',
  summary: 'Additional Admin screens',
  collapsedByDefault: true,
};

export interface BuildAdminHomeDestinationsOptions {
  baseDestinations: readonly AdminDestinationItem[];
  developerPagesVisible: boolean;
  canOpenPayAndHours: boolean;
  trendsEnabled: boolean;
  contactsEnabled: boolean;
  familiesEnabled?: boolean;
  flagsViewEnabled: boolean;
  waitlistEnabled: boolean;
  birthdaysEnabled: boolean;
  groupTextsEnabled: boolean;
  officeInboxEnabled?: boolean;
  twoPaneEnabled?: boolean;
  doTodayEnabled?: boolean;
  officeStatus: OfficeStatus | null | undefined;
}

const DEV_KEYS = new Set(['data-health', 'settings', 'feature-flags']);

/**
 * Builds the deduplicated unified Admin destinations list (removing the legacy nested 'office' tab-strip entry
 * and replacing it with direct screens gated by each existing officeStatus flag).
 */
export function buildAdminHomeDestinations(opts: BuildAdminHomeDestinationsOptions): AdminDestinationItem[] {
  const out: AdminDestinationItem[] = [];
  const seen = new Set<string>();
  const add = (item: AdminDestinationItem) => {
    if (seen.has(item.key)) return;
    seen.add(item.key);
    out.push(item);
  };

  for (const item of opts.baseDestinations) {
    if (item.key === 'office') continue; // replaced by direct Office destinations (no nested tab strip)
    if (!opts.developerPagesVisible && DEV_KEYS.has(item.key)) continue;
    if (item.key === 'attendance-trends' && !opts.trendsEnabled) continue;
    if (item.key === 'contacts' && !opts.contactsEnabled) continue;
    if (item.key === 'feature-flags' && !opts.flagsViewEnabled) continue;
    if (item.key === 'trials-waitlist' && !opts.waitlistEnabled) continue;
    if (item.key === 'birthdays' && !opts.birthdaysEnabled) continue;
    add(item);
  }

  if (opts.familiesEnabled) {
    add({ key: 'families', label: 'Families', detail: 'Households with sibling cards, guardians, memberships and contact issues' });
  }
  if (opts.groupTextsEnabled) {
    add({ key: 'group-texts', label: 'Group texts (preview)', detail: 'Build a recipient list and preview a group text (read only)' });
  }
  if (opts.officeInboxEnabled) {
    add({ key: 'office-inbox', label: 'Admin Inbox', detail: 'Messages and Admin actions' });
  }
  if (opts.twoPaneEnabled) {
    add({ key: 'work-items', label: 'Work Items (two-pane)', detail: 'Left list + always-open Action Plan, Convo With AI, and Comms pane' });
    add({ key: 'office-inbox-two-pane', label: 'Admin Inbox (two-pane)', detail: 'Messages threads paired with the linked Work Item Action Plan' });
  }
  if (opts.doTodayEnabled) {
    add({ key: 'prospects-do-today', label: 'Prospects do today', detail: 'Prospect follow-ups, suggested replies and history' });
    add({ key: 'members-do-today', label: 'Members do today', detail: 'Member follow-ups, suggested replies and history' });
  }

  const st = opts.officeStatus;
  const fullOffice = st?.enabled === true;
  const pinsOnly = st?.pinsOnly === true && !fullOffice;
  const addOffice = (key: DirectOfficeDestination) => add({ key, label: DIRECT_OFFICE_META[key].label, detail: DIRECT_OFFICE_META[key].detail });

  if (fullOffice) {
    addOffice('office-followups');
    addOffice('office-pipeline');
    addOffice('office-leads');
    addOffice('office-requests');
    if (st?.retention) addOffice('office-checkins');
    if (st?.lostFound) addOffice('office-lostfound');
    if (st?.memberships) addOffice('office-memberships');
    if (st?.walkIns) addOffice('office-walkins');
    addOffice('office-suggestions');
    addOffice('office-msgsetup');
    addOffice('office-upcoming');
    if (st?.adminPins) addOffice('office-pins');
  } else if (pinsOnly) {
    addOffice('office-pins');
    addOffice('office-msgsetup');
    addOffice('office-upcoming');
  }

  if ((fullOffice || pinsOnly) && opts.canOpenPayAndHours && st?.payrollClock !== false) {
    addOffice('office-pay');
  }

  return out;
}

export function groupAdminHomeDestinations(destinations: readonly AdminDestinationItem[]): AdminHomeSection[] {
  const byKey = new Map<string, AdminDestinationItem>();
  for (const item of destinations) {
    if (!byKey.has(item.key)) byKey.set(item.key, item);
  }
  const assigned = new Set<string>();
  const sections: AdminHomeSection[] = [];

  for (const def of ADMIN_HOME_SECTIONS) {
    const items: AdminDestinationItem[] = [];
    for (const key of def.keys) {
      const match = byKey.get(key);
      if (match) {
        items.push(match);
        assigned.add(key);
      }
    }
    if (items.length > 0) {
      sections.push({
        id: def.id,
        title: def.title,
        summary: def.summary,
        collapsedByDefault: def.collapsedByDefault,
        requiresFreshPin: def.requiresFreshPin,
        items,
      });
    }
  }

  const extra = [...byKey.values()].filter((item) => !assigned.has(item.key));
  if (extra.length > 0) {
    sections.push({
      id: ADMIN_HOME_MORE_META.id,
      title: ADMIN_HOME_MORE_META.title,
      summary: ADMIN_HOME_MORE_META.summary,
      collapsedByDefault: ADMIN_HOME_MORE_META.collapsedByDefault,
      items: extra,
    });
  }

  return sections;
}

function normalizeSearch(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export interface AdminHomeSearchMatch {
  item: AdminDestinationItem;
  sectionTitle: string;
  sectionId: AdminHomeSectionId;
}

export function filterAdminHomeDestinations(
  sections: readonly AdminHomeSection[],
  query: string,
): AdminHomeSearchMatch[] {
  const trimmed = normalizeSearch(query.trim());
  if (!trimmed) return [];
  const terms = trimmed.split(/\s+/).filter(Boolean);
  const matches: AdminHomeSearchMatch[] = [];
  for (const section of sections) {
    for (const item of section.items) {
      const haystack = normalizeSearch(`${item.label} ${item.detail} ${item.key} ${section.title}`);
      if (terms.every((term) => haystack.includes(term))) {
        matches.push({ item, sectionTitle: section.title, sectionId: section.id });
      }
    }
  }
  return matches;
}

export interface NeedsAttentionCard {
  id: 'followups' | 'checkins' | 'walkins' | 'trials-waitlist' | 'pause-returns' | 'billing-gaps';
  label: string;
  subtitle: string;
  destination: AdminDestination;
  /** Number to display, or null when still loading / not yet read. */
  count: number | null;
}

export interface NeedsAttentionInputs {
  officeEnabled: boolean;
  retentionEnabled: boolean;
  walkInsEnabled: boolean;
  trialsWaitlistEnabled: boolean;
  followupsCount: number | null;
  checkinsCount: number | null;
  walkInsCount: number | null;
  trialsWaitlistCount: number | null;
  pauseReturnsCount: number | null;
  billingGapsCount: number | null;
}

/**
 * Up to 6 "Needs attention today" cards in display order:
 * Follow-ups, Check-ins (missed 2+), Added by hand (to review), Trials & waitlist, Pause returns, Billing gaps.
 */
export function buildNeedsAttentionCards(inputs: NeedsAttentionInputs): NeedsAttentionCard[] {
  const cards: NeedsAttentionCard[] = [];
  if (inputs.officeEnabled) {
    cards.push({
      id: 'followups',
      label: 'Follow-ups',
      subtitle: 'Overdue & due today',
      destination: 'office-followups',
      count: inputs.followupsCount,
    });
  }
  if (inputs.officeEnabled && inputs.retentionEnabled) {
    cards.push({
      id: 'checkins',
      label: 'Check-ins',
      subtitle: 'Missed 2+ classes',
      destination: 'office-checkins',
      count: inputs.checkinsCount,
    });
  }
  if (inputs.officeEnabled && inputs.walkInsEnabled) {
    cards.push({
      id: 'walkins',
      label: 'Added by hand',
      subtitle: 'To review',
      destination: 'office-walkins',
      count: inputs.walkInsCount,
    });
  }
  if (inputs.trialsWaitlistEnabled) {
    cards.push({
      id: 'trials-waitlist',
      label: 'Trials & waitlist',
      subtitle: 'Trials this week & waiting',
      destination: 'trials-waitlist',
      count: inputs.trialsWaitlistCount,
    });
  }
  cards.push({
    id: 'pause-returns',
    label: 'Pause returns',
    subtitle: 'Returning soon & needs date check',
    destination: 'pause-returns',
    count: inputs.pauseReturnsCount,
  });
  cards.push({
    id: 'billing-gaps',
    label: 'Billing gaps',
    subtitle: 'Unlinked enrollments & plans',
    destination: 'billing-gaps',
    count: inputs.billingGapsCount,
  });
  return cards.slice(0, 6);
}

/** Matches PauseReturns.tsx: pauses ending within 14 days plus missing/past end dates. */
export function countPauseReturns(rows: readonly EnrollmentDirectoryRow[], today: string): number {
  const through = addDays(today, RETENTION_RULES.pauseSoonDays);
  let total = 0;
  for (const row of rows) {
    const isPaused = row.statusGroup === 'Paused (spot held)'
      || (row.statusGroup === 'Active' && Boolean(row.pauseStart && row.pauseEnd && row.pauseStart < today && today <= row.pauseEnd));
    if (!isPaused) continue;
    const upcoming = Boolean(row.pauseEnd && today <= row.pauseEnd && row.pauseEnd <= through);
    const review = !row.pauseEnd || row.pauseEnd < today;
    if (upcoming || review) total++;
  }
  return total;
}

/** Counts unlinked active students plus memberships without active coverage when Billing_Memberships is available. */
export function countBillingGaps(report: BillingGapsReport | undefined): number | null {
  if (!report || !report.available) return null;
  return report.students.length + report.memberships.length;
}
