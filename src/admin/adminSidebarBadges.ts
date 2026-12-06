import type { AdminDestination } from './AdminMenu';

export type AdminSidebarBadgeKey =
  | 'inbox'
  | 'prospects-do-today'
  | 'members-do-today'
  | 'admin-do-today'
  | 'send-mass-sms'
  | AdminDestination;

export type AdminSidebarBadgeCounts = Partial<Record<AdminSidebarBadgeKey, number>>;

export interface AdminSidebarBadgeProvider {
  getCounts(): AdminSidebarBadgeCounts;
}

/**
 * Placeholder counts for P1 sidebar shell (real data providers arrive in P2/P3).
 */
export const PLACEHOLDER_SIDEBAR_BADGES: Readonly<AdminSidebarBadgeCounts> = Object.freeze({
  inbox: 0,
  'prospects-do-today': 0,
  'members-do-today': 0,
  'admin-do-today': 0,
  'send-mass-sms': 0,
});

export function normalizeBadgeCount(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function createPlaceholderBadgeProvider(
  overrides: AdminSidebarBadgeCounts = {},
): AdminSidebarBadgeProvider {
  return {
    getCounts: () => ({ ...PLACEHOLDER_SIDEBAR_BADGES, ...overrides }),
  };
}

export const defaultAdminSidebarBadgeProvider: AdminSidebarBadgeProvider = createPlaceholderBadgeProvider();
