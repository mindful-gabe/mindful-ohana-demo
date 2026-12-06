// v1.9.4: Office > Memberships state. READ only: one GET (admin session), no write calls exist here.
import { computed, signal } from '@preact/signals';
import { api, ApiError, NetworkError, type OfficeMemberships } from '../api';
import { officeStatus } from './office';
import { attentionOf, buildViews, groupFamilies, matches, totalsOf } from '../domain/memberships';

export type MembershipsView = 'members' | 'attention' | 'totals';
export const membershipsData = signal<OfficeMemberships | null>(null);
export const membershipsError = signal<string | null>(null);
export const membershipsLoading = signal(false);
export const membershipsQuery = signal('');
export const membershipsView = signal<MembershipsView>('members');
export const membershipsShowInactive = signal(false);

export const membershipsOn = () => !!officeStatus.value?.memberships;

// v1.14.36 (item 8): the shared Admin-session helper (Admin elevation, or Office unlocked inside Admin)
import { adminToken } from './adminSession';

export async function loadMemberships(force = false): Promise<void> {
  if (membershipsLoading.value || (!force && membershipsData.value)) return;
  const t = adminToken();
  if (!t) {
    membershipsError.value = 'Admin timed out. Close Admin and open it again.';
    return;
  }
  membershipsLoading.value = true;
  membershipsError.value = null;
  try {
    membershipsData.value = await api.getOfficeMemberships(t);
  } catch (e) {
    membershipsError.value =
      e instanceof NetworkError ? "Couldn't reach Airtable. Check the connection and try again." : e instanceof ApiError ? e.message : "Couldn't load memberships.";
  } finally {
    membershipsLoading.value = false;
  }
}

export const membershipViews = computed(() => (membershipsData.value ? buildViews(membershipsData.value) : []));
export const membershipTotals = computed(() => totalsOf(membershipViews.value));
export const membershipAttention = computed(() => (membershipsData.value ? attentionOf(membershipViews.value, membershipsData.value) : null));
export const membershipFamilies = computed(() =>
  groupFamilies(membershipViews.value.filter((v) => (membershipsShowInactive.value || v.m.active) && matches(v, membershipsQuery.value))),
);
/** Search also narrows "Needs attention" (by the student's last name for unbilled enrollments). */
export const attentionFiltered = computed(() => {
  const a = membershipAttention.value;
  const q = membershipsQuery.value;
  if (!a || !q.trim()) return a;
  const keep = (v: Parameters<typeof matches>[0]) => matches(v, q);
  const n = q.trim().toLowerCase();
  const rateWarnings = a.rateWarnings.map((g) => ({ ...g, rows: g.rows.filter(keep) })).filter((g) => g.rows.length);
  const expected = a.expected.map((g) => ({ ...g, rows: g.rows.filter(keep) })).filter((g) => g.rows.length);
  const rateInfo = a.rateInfo.map((g) => ({ ...g, rows: g.rows.filter(keep) })).filter((g) => g.rows.length);
  const membersWarnings = a.membersWarnings.filter(keep);
  const unusual = a.unusual.filter(keep);
  const unbilled = a.unbilled.filter((e) => (e.student?.last ?? '').toLowerCase().startsWith(n));
  return { rateWarnings, expected, rateInfo, membersWarnings, unusual, unbilled, count: rateWarnings.reduce((s, g) => s + g.rows.length, 0) + membersWarnings.length + unbilled.length + unusual.length };
});
