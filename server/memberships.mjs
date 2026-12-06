// v1.9.4 (Gabe, Nov 18 2026): Office > Memberships for Renee. READ ONLY against Airtable.
// Billing_Memberships (+ linked Students, payer Guardians) and billable Enrollments with no membership.
// Nothing here writes; the Airtable client only allows GET on these tables.
import { flagOn } from './flagDefaults.mjs';
import { SERVERLOG_PREFIX, SERVERLOG_PER_DAY } from './platform.mjs';

export const BILLING_MEMBERSHIPS_TABLE = 'tblDemojwblTISjAy';

/** Billing_Memberships field IDs. billing_id and notes are NOT read. */
export const BM = Object.freeze({
  name: 'fldDemobxtohplvRJ', // membership_name ("Flint — Braxton — Minis Jiu-Jitsu, 1x/week (Spark 4460899)")
  status: 'fldDemoyTfHRWkAst', // single select (Active, …)
  statusApp: 'fldDemoaHctdBYVVf', // text ("Active")
  monthlyRate: 'fldDemojpVLRNKqdq',
  listRate: 'fldDemodXpPgUVPgJ',
  scholarshipPercent: 'fldDemozwinBSFryn', // 1 = 100%
  scholarshipAmount: 'fldDemoawGiEPlhVW',
  discountType: 'fldDemohUVQpBxrdz', // multiple select
  billingSystem: 'fldDemoItXoDpGatK', // Spark / Square / Manual / Cash / Other
  weekType: 'fldDemojMglOycgeg',
  startDate: 'fldDemoEUigdXnlLo',
  endDate: 'fldDemoTgZRBKOduV',
  enrollments: 'fldDemodrPEPAOMoZ',
  members: 'fldDemoVChJNQMrKr', // link -> Students
  memberCount: 'fldDemoStByJLXKQk',
  membersCheck: 'fldDemokQANCQutOk', // "OK" or "⚠ …"
  payer: 'fldDemoGisNLaSfcS', // link -> Guardians
  payerName: 'fldDemocKvSdbHmqc', // lookup
  billableCount: 'fldDemoxGBTXNfGIr',
  expectedRate: 'fldDemoHfuobLRLLj',
  rateDifference: 'fldDemoxhDeKmJCgW',
  rateCheck: 'fldDemojqWgxKKaiq', // "OK", "OK – 100% scholarship", "n/a – …", "⚠ …"
});
/** Enrollments fields for "billable with no membership". */
export const BM_ENR = Object.freeze({
  student: 'fldDemoTYEQJkdOCx',
  classLink: 'fldDemoeFWHxbNLBq',
  status: 'fldDemoqJSITiVjfF',
  isBillable: 'fldDemojWjRrDfKYu',
  membershipCheck: 'fldDemojZbMZnquSW',
  activeMembershipCount: 'fldDemoatXnxSPspn',
});
export const BM_STU = Object.freeze({ name: 'fldDemoanOklPBrtX', first: 'fldDemoGBkxrkzESK', last: 'fldDemoDfDwqWDFou' });
export const BM_GUA = Object.freeze({ first: 'fldDemoGuUXsqqGPT', last: 'fldDemobGQEKwlEMh' });

export const BM_FORMULA = 'TRUE()';
export const BM_ENR_FORMULA = '{is_billable}=1';
export const MEMBERSHIPS_CACHE_MS = 5 * 60_000;

/** TEST: on unless MIMA_OFFICE_MEMBERSHIPS=0. Production: only with MIMA_OFFICE_MEMBERSHIPS=1. */
// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function officeMembershipsEnabled(env = {}, profile = 'test') {
  return flagOn(env, 'MIMA_OFFICE_MEMBERSHIPS', profile !== 'production');
}

const text = (v) => {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(text).filter(Boolean).join(', ');
  if (typeof v === 'object') return String(v.name ?? '').trim();
  return String(v).trim();
};
const num = (v) => {
  const x = Array.isArray(v) ? v[0] : v;
  if (x == null || x === '') return null;
  const n = typeof x === 'number' ? x : Number(String(x).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const ids = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === 'object' && x ? x.id : x)).filter((x) => typeof x === 'string' && /^rec[A-Za-z0-9]{14}$/.test(x)) : []);
const names = (v) => (Array.isArray(v) ? v.map(text).filter(Boolean) : text(v) ? [text(v)] : []);
const date = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

/** "OK…" -> ok, "n/a…" -> info, anything else that is set (⚠ …) -> warn. Blank -> unknown. */
export function checkLevel(v) {
  const s = text(v);
  if (!s) return 'unknown';
  if (/^ok\b/i.test(s)) return 'ok';
  if (/^n\/a\b/i.test(s)) return 'info';
  return 'warn';
}

/** Plan from the membership name: "Last — First — Plan (Spark 123)" -> "Plan" (billing IDs are dropped). */
export function planOf(name) {
  const parts = String(name || '').split(/\s+[—–]\s+/);
  const plan = parts.length >= 3 ? parts.slice(2).join(' — ') : parts.length === 2 ? parts[1] : '';
  return plan.replace(/\s*\((?:Spark|Square|Manual|Cash|Other)\b[^)]*\)\s*$/i, '').trim() || null;
}

export function membershipOf(rec) {
  const f = rec.fields || {};
  const name = text(f[BM.name]);
  const status = text(f[BM.status]) || text(f[BM.statusApp]) || null;
  const statusApp = text(f[BM.statusApp]) || null;
  return {
    id: rec.id,
    name: name.replace(/\s*\((?:Spark|Square)\s+[^)]*\)\s*$/i, '') || 'Membership',
    plan: planOf(name),
    status: statusApp || status,
    active: /^active$/i.test(statusApp || status || ''),
    monthlyRate: num(f[BM.monthlyRate]),
    listRate: num(f[BM.listRate]),
    scholarshipPercent: num(f[BM.scholarshipPercent]),
    scholarshipAmount: num(f[BM.scholarshipAmount]),
    discounts: names(f[BM.discountType]),
    billingSystem: text(f[BM.billingSystem]) || null,
    weekType: text(f[BM.weekType]) || null,
    startDate: date(f[BM.startDate]),
    endDate: date(f[BM.endDate]),
    studentIds: ids(f[BM.members]),
    enrollmentCount: ids(f[BM.enrollments]).length,
    memberCount: num(f[BM.memberCount]),
    membersCheck: text(f[BM.membersCheck]) || null,
    membersLevel: checkLevel(f[BM.membersCheck]),
    payerId: ids(f[BM.payer])[0] || null,
    payerName: names(f[BM.payerName])[0] || null,
    billableCount: num(f[BM.billableCount]),
    expectedRate: num(f[BM.expectedRate]),
    rateDifference: num(f[BM.rateDifference]),
    rateCheck: text(f[BM.rateCheck]) || null,
    rateLevel: checkLevel(f[BM.rateCheck]),
  };
}

/** A billable enrollment whose membership_check is not OK (null when it is fine). */
export function unbilledEnrollmentOf(rec) {
  const f = rec.fields || {};
  if (num(f[BM_ENR.isBillable]) !== 1 && f[BM_ENR.isBillable] !== true) return null;
  const check = text(f[BM_ENR.membershipCheck]);
  if (checkLevel(check) === 'ok') return null;
  return {
    id: rec.id,
    studentId: ids(f[BM_ENR.student])[0] || null,
    classId: ids(f[BM_ENR.classLink])[0] || null,
    status: text(f[BM_ENR.status]) || null,
    membershipCheck: check || null,
    activeMembershipCount: num(f[BM_ENR.activeMembershipCount]),
  };
}

export function personOf(rec, F) {
  const f = rec.fields || {};
  const first = text(f[F.first]);
  const last = text(f[F.last]);
  const name = (F.name && text(f[F.name])) || [first, last].filter(Boolean).join(' ');
  return { id: rec.id, name: name || null, first: first || null, last: last || (name ? name.split(/\s+/).slice(-1)[0] : null) };
}

/** Append one line to the Office server log (same store key as the platform beacon log). Never throws. */
export async function serverLogLine(store, nowMs, line, hstDay) {
  if (!store) return;
  try {
    const key = `${SERVERLOG_PREFIX}${hstDay(nowMs)}`;
    const day = (await store.get(key)) || [];
    await store.set(key, [...(Array.isArray(day) ? day : []), { at: new Date(nowMs).toISOString(), line }].slice(-SERVERLOG_PER_DAY));
  } catch {
    /* the function log line is enough */
  }
}
