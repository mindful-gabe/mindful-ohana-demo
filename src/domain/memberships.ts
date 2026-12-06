// v1.9.4: Office > Memberships, pure helpers (READ only; nothing here writes anywhere).
import type { OfficeMembership, OfficeMemberships, OfficePerson, OfficeUnbilledEnrollment } from '../api/contract';

export interface MembershipView {
  m: OfficeMembership;
  students: OfficePerson[];
  payer: OfficePerson | null;
  /** Family key = payer (or the membership itself when there is no payer). */
  family: string;
  familyLabel: string;
  badges: Badge[];
  /** Dollars of scholarship per month; null = can't tell (list_rate blank). 0 = no scholarship. */
  scholarship: number | null;
  unusual: string | null;
}
export interface Badge {
  kind: 'scholarship' | 'discount' | 'billing' | 'status';
  label: string;
}
export interface FamilyGroup {
  key: string;
  label: string;
  rows: MembershipView[];
  monthly: number;
}
export interface Totals {
  active: number;
  inactive: number;
  /** Sum of monthly_rate over ACTIVE memberships (blank counts as 0 and is listed under "rate blank"). */
  monthly: number;
  rateBlank: number;
  /** Sum of the scholarships we CAN compute (list_rate set); null when none can be computed. */
  scholarship: number | null;
  scholarshipRows: number;
  /** Scholarship rows we can't put a dollar figure on (list_rate blank). */
  scholarshipUnknown: number;
  families: number;
  byBilling: { system: string; count: number; monthly: number }[];
}
export interface Attention {
  rateWarnings: { check: string; rows: MembershipView[] }[];
  /** v1.9.5: rate_check groups that are EXPECTED for now ("enrollment rates missing"): one line + count, not in `count`. */
  expected: { check: string; rows: MembershipView[] }[];
  rateInfo: { check: string; rows: MembershipView[] }[];
  membersWarnings: MembershipView[];
  unbilled: (OfficeUnbilledEnrollment & { student: OfficePerson | null })[];
  unusual: MembershipView[];
  count: number;
}

const isScholarship = (m: OfficeMembership) => m.discounts.some((d) => /scholar/i.test(d)) || (m.scholarshipPercent ?? 0) > 0 || (m.scholarshipAmount ?? 0) > 0;
const cents = (n: number) => Math.round(n * 100) / 100;

/** Scholarship $/month. Blank (null) when list_rate is blank: we never guess the full price. */
export function scholarshipOf(m: OfficeMembership): number | null {
  if (!isScholarship(m)) return 0;
  if (m.listRate == null) return null;
  if (m.scholarshipAmount != null) return cents(m.scholarshipAmount);
  if (m.scholarshipPercent != null) return cents(m.listRate * Math.min(1, Math.max(0, m.scholarshipPercent)));
  return cents(Math.max(0, m.listRate - (m.monthlyRate ?? 0)));
}

export function badgesOf(m: OfficeMembership): Badge[] {
  const out: Badge[] = [];
  if (isScholarship(m)) {
    const pct = m.scholarshipPercent != null ? `${Math.round(m.scholarshipPercent * 100)}%` : null;
    out.push({ kind: 'scholarship', label: pct ? `Scholarship ${pct}` : 'Scholarship' });
  }
  for (const d of m.discounts) if (!/scholar/i.test(d)) out.push({ kind: 'discount', label: d });
  if (m.billingSystem) out.push({ kind: 'billing', label: m.billingSystem });
  if (!m.active) out.push({ kind: 'status', label: m.status || 'Not active' });
  return out;
}

/**
 * "Unusual rate": an ACTIVE membership whose monthly_rate is
 * blank; or $0 with no scholarship; or has odd cents (not .00 / .50); or is a rate no other active
 * membership uses, with no discount or scholarship to explain it (skipped when rate_check already warns).
 */
export function unusualRates(rows: OfficeMembership[]): Map<string, string> {
  const active = rows.filter((m) => m.active);
  const freq = new Map<number, number>();
  for (const m of active) if (m.monthlyRate != null) freq.set(m.monthlyRate, (freq.get(m.monthlyRate) ?? 0) + 1);
  const out = new Map<string, string>();
  for (const m of active) {
    const r = m.monthlyRate;
    const explained = isScholarship(m) || m.discounts.length > 0;
    if (r == null) out.set(m.id, 'Monthly rate is blank');
    else if (r === 0 && !isScholarship(m)) out.set(m.id, '$0 with no scholarship');
    else if (Math.round(r * 100) % 50 !== 0) out.set(m.id, `Odd amount (${money(r)})`);
    else if (!explained && m.rateLevel !== 'warn' && r > 0 && (freq.get(r) ?? 0) === 1 && active.length >= 5) out.set(m.id, `Only membership at ${money(r)}`);
  }
  return out;
}

export function money(n: number | null | undefined): string {
  if (n == null) return '—';
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function buildViews(d: OfficeMemberships): MembershipView[] {
  const stu = new Map(d.students.map((p) => [p.id, p]));
  const pay = new Map(d.payers.map((p) => [p.id, p]));
  const unusual = unusualRates(d.memberships);
  return d.memberships.map((m) => {
    const students = m.studentIds.map((id) => stu.get(id)).filter((x): x is OfficePerson => !!x);
    const payer = (m.payerId && pay.get(m.payerId)) || (m.payerName ? { id: m.payerId ?? '', name: m.payerName, first: null, last: m.payerName.split(/\s+/).slice(-1)[0] ?? null } : null);
    const familyName = payer?.last || students[0]?.last || m.name.split(/\s+[—–]\s+/)[0] || 'Family';
    return {
      m,
      students,
      payer,
      family: m.payerId || payer?.name || m.id,
      familyLabel: payer?.name ? `${familyName} family (payer ${payer.name})` : `${familyName} family`,
      badges: badgesOf(m),
      scholarship: scholarshipOf(m),
      unusual: unusual.get(m.id) ?? null,
    };
  });
}

const norm = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Search by student or guardian (payer) LAST name; falls back to the membership name. Empty query = everything. */
export function matches(v: MembershipView, q: string): boolean {
  const n = norm(q);
  if (!n) return true;
  const lasts = [...v.students.map((s) => s.last), v.payer?.last].map(norm).filter(Boolean);
  if (lasts.some((l) => l.startsWith(n) || l.split(/[\s-]+/).some((p) => p.startsWith(n)))) return true;
  return norm(v.m.name.split(/\s+[—–]\s+/)[0]).startsWith(n);
}

export function groupFamilies(rows: MembershipView[]): FamilyGroup[] {
  const map = new Map<string, FamilyGroup>();
  for (const v of rows) {
    const g = map.get(v.family) ?? { key: v.family, label: v.familyLabel, rows: [], monthly: 0 };
    g.rows.push(v);
    if (v.m.active) g.monthly = cents(g.monthly + (v.m.monthlyRate ?? 0));
    map.set(v.family, g);
  }
  return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export function totalsOf(rows: MembershipView[]): Totals {
  const act = rows.filter((v) => v.m.active);
  const sch = act.filter((v) => v.scholarship !== 0);
  const known = sch.filter((v) => v.scholarship != null);
  const bill = new Map<string, { system: string; count: number; monthly: number }>();
  for (const v of act) {
    const k = v.m.billingSystem || 'Not set';
    const b = bill.get(k) ?? { system: k, count: 0, monthly: 0 };
    b.count += 1;
    b.monthly = cents(b.monthly + (v.m.monthlyRate ?? 0));
    bill.set(k, b);
  }
  return {
    active: act.length,
    inactive: rows.length - act.length,
    monthly: cents(act.reduce((s, v) => s + (v.m.monthlyRate ?? 0), 0)),
    rateBlank: act.filter((v) => v.m.monthlyRate == null).length,
    scholarship: known.length ? cents(known.reduce((s, v) => s + (v.scholarship ?? 0), 0)) : null,
    scholarshipRows: sch.length,
    scholarshipUnknown: sch.length - known.length,
    families: new Set(act.map((v) => v.family)).size,
    byBilling: [...bill.values()].sort((a, b) => b.count - a.count),
  };
}

/** v1.9.5: "⚠ enrollment rates missing" is expected until enrollment rates are filled in (Gabe, Nov 18). */
export function isExpectedCheck(check: string | null | undefined): boolean {
  return /enrollment rates? missing/i.test(check ?? '');
}

export function attentionOf(rows: MembershipView[], d: OfficeMemberships): Attention {
  const act = rows.filter((v) => v.m.active);
  const group = (level: 'warn' | 'info') => {
    const g = new Map<string, MembershipView[]>();
    for (const v of act.filter((x) => x.m.rateLevel === level || (level === 'warn' && x.m.rateLevel === 'unknown'))) {
      const k = v.m.rateCheck || 'rate_check is blank';
      g.set(k, [...(g.get(k) ?? []), v]);
    }
    return [...g.entries()].map(([check, r]) => ({ check, rows: r })).sort((a, b) => b.rows.length - a.rows.length);
  };
  const stu = new Map(d.students.map((p) => [p.id, p]));
  const all = group('warn');
  const rateWarnings = all.filter((g) => !isExpectedCheck(g.check));
  const expected = all.filter((g) => isExpectedCheck(g.check));
  const membersWarnings = act.filter((v) => v.m.membersLevel !== 'ok');
  const unbilled = d.unbilledEnrollments.map((e) => ({ ...e, student: (e.studentId && stu.get(e.studentId)) || null }));
  const unusual = act.filter((v) => v.unusual);
  return {
    rateWarnings,
    expected,
    rateInfo: group('info'),
    membersWarnings,
    unbilled,
    unusual,
    count: rateWarnings.reduce((s, g) => s + g.rows.length, 0) + membersWarnings.length + unbilled.length + unusual.length,
  };
}
