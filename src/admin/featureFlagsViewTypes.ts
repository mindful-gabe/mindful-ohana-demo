export const flagGroups = ['Admin', 'Admin screens', 'Attendance', 'Messaging', 'Billing', 'Promotions', 'Payroll', 'Other'] as const;
export type FlagGroup = typeof flagGroups[number];
export type FlagSite = 'TEST' | 'LIVE';
export type FlagSource = 'set on this site' | 'default (finished features on)' |
  'old default (MIMA_FLAG_DEFAULTS=0)' | 'kept off by Gabe' | 'not computed' | 'unset (Send blocked)';
export interface FlagState {
  // Unknown is deliberately not represented as OFF.
  enabled: boolean | null;
  source: FlagSource;
}
export interface FeatureFlagsRow {
  name: string;
  label: string;
  group: FlagGroup;
  TEST: FlagState;
  LIVE: FlagState;
}
export interface FeatureFlagsReport {
  currentSite: FlagSite;
  flags: FeatureFlagsRow[];
  notInRegistry: string[];
}
export type FlagsFilter = 'all' | 'on' | 'off' | 'different';

export function filterFeatureFlags(report: FeatureFlagsReport, filter: FlagsFilter, search: string): FeatureFlagsRow[] {
  const query = search.trim().toLowerCase();
  return report.flags.filter((row) => {
    if (!row.name.toLowerCase().includes(query)) return false;
    if (filter === 'different') return row.TEST.enabled !== null && row.LIVE.enabled !== null && row.TEST.enabled !== row.LIVE.enabled;
    return filter === 'all' || row[report.currentSite].enabled === (filter === 'on');
  });
}
