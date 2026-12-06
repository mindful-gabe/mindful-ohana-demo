// Mindful Ohana (v1.14.116): the family's membership & billing summary, READ ONLY, behind FAMILY_FLAG_SHOW_BILLING (TEST on, LIVE
// off). Only memberships the signed-in guardian PAYS for (Guardians.billing_memberships_paid), so a guardian never sees rates another
// guardian pays. GET only by construction. Never reads billing_id,
// notes, Spark / Square ids or the rate-check columns; never writes; never charges, texts or emails anyone.

const GUARDIANS_TABLE = 'tblDemoYzEzPfdHry';
const BILLING_MEMBERSHIPS_TABLE = 'tblDemojwblTISjAy';
const G_PAID = 'fldDemosYSJedHxjF'; // Guardians.billing_memberships_paid (link -> Billing_Memberships)
export const BILL = Object.freeze({
  statusApp: 'fldDemoaHctdBYVVf',
  monthlyRate: 'fldDemojpVLRNKqdq',
  weekType: 'fldDemojMglOycgeg',
  startDate: 'fldDemoEUigdXnlLo',
  endDate: 'fldDemoTgZRBKOduV',
  members: 'fldDemoVChJNQMrKr', // link -> Students (record ids; mapped to the family's own children's first names)
  classes: 'fldDemotVTllIXjGQ', // lookup: class names
  discountType: 'fldDemohUVQpBxrdz',
  scholarshipPercent: 'fldDemozwinBSFryn', // 1 = 100%
  billingSystem: 'fldDemoItXoDpGatK',
  nextChargeDate: 'fldDemoMSNqYcumsT',
  nextChargeAmount: 'fldDemokQueAXnTXe',
  lastPaid: 'fldDemowLUUKLJRtp',
});
// Defense in depth: Billing_Memberships.payer (link -> Guardians, server-only check, never sent to the browser).
export const BILL_PAYER_FIELD = 'fldDemoGisNLaSfcS';
export const BILLING_CACHE_MS = 5 * 60_000;

const text = (v) => (v == null ? '' : Array.isArray(v) ? v.map(text).filter(Boolean).join(', ') : typeof v === 'object' ? String(v.name ?? '').trim() : String(v).trim());
const list = (v) => (Array.isArray(v) ? v.map(text).filter(Boolean) : text(v) ? [text(v)] : []);
const cents = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) : null);
const date = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const latestDate = (v) => {
  const ds = (Array.isArray(v) ? v : [v]).map((x) => date(text(x))).filter(Boolean).sort();
  return ds.length ? ds[ds.length - 1] : null;
};
const rec = (id) => typeof id === 'string' && /^rec[A-Za-z0-9]{14}$/.test(id);

const statusRank = (s) => (/active/i.test(s) ? 0 : /pause|hold|pending|past/i.test(s) ? 1 : /cancel|end|inactive|stop/i.test(s) ? 3 : 2);
export function sortMemberships(items) {
  return [...items].sort((a, b) => statusRank(a.status) - statusRank(b.status) || String(b.startDate || '').localeCompare(String(a.startDate || '')));
}

/** One membership in the family-safe shape. `childNames` maps the family's own student ids to first names. */
export function publicMembership(r, childNames) {
  const f = r.fields || {};
  const pct = typeof f[BILL.scholarshipPercent] === 'number' ? Math.round(f[BILL.scholarshipPercent] * 100) : null;
  const memberIds = Array.isArray(f[BILL.members]) ? f[BILL.members] : [];
  return {
    kids: memberIds.map((id) => childNames.get(id)).filter(Boolean),
    classes: list(f[BILL.classes]),
    plan: text(f[BILL.weekType]) || null,
    status: text(f[BILL.statusApp]) || 'Unknown',
    monthlyCents: cents(f[BILL.monthlyRate]),
    discounts: list(f[BILL.discountType]),
    scholarshipPercent: pct && pct > 0 ? pct : null,
    startDate: date(f[BILL.startDate]),
    endDate: date(f[BILL.endDate]),
    nextCharge: date(f[BILL.nextChargeDate]) ? { date: date(f[BILL.nextChargeDate]), cents: cents(f[BILL.nextChargeAmount]) } : null,
    lastPaid: latestDate(f[BILL.lastPaid]),
    paidVia: text(f[BILL.billingSystem]) || null,
  };
}

/** Read-only Airtable reader (the family app's read token). One family's paid memberships, cached 5 minutes. */
export function createAirtableBillingReader({ baseId, pat, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  if (!baseId || !/^app[A-Za-z0-9]{14}$/.test(baseId)) throw new Error('billing reader: baseId missing');
  if (!pat) throw new Error('billing reader: pat missing');
  const root = `https://api.airtable.com/v0/${baseId}`;
  const cache = new Map();
  async function get(table, ids, fields) {
    const out = [];
    for (let i = 0; i < ids.length; i += 50) {
      const qs = new URLSearchParams({ returnFieldsByFieldId: 'true', pageSize: '100', filterByFormula: `OR(${ids.slice(i, i + 50).map((id) => `RECORD_ID()='${id}'`).join(',')})` });
      for (const f of fields) qs.append('fields[]', f);
      const res = await fetchImpl(`${root}/${table}?${qs}`, { method: 'GET', headers: { authorization: `Bearer ${pat}` } });
      if (!res.ok) throw new Error(`airtable_${res.status}`);
      out.push(...((await res.json()).records || []));
    }
    return out;
  }
  const billFields = [...Object.values(BILL), BILL_PAYER_FIELD];
  return {
    name: 'airtable',
    async forFamily(familyKey, gids, children) {
      const hit = cache.get(familyKey);
      if (hit && now() - hit.at < BILLING_CACHE_MS) return hit.value;
      const guardianIds = (gids || []).filter(rec);
      if (!guardianIds.length) return { ok: true, memberships: [] };
      const guardianSet = new Set(guardianIds);
      const guardians = await get(GUARDIANS_TABLE, guardianIds, [G_PAID]);
      const ids = [...new Set(guardians.flatMap((g) => (Array.isArray(g.fields?.[G_PAID]) ? g.fields[G_PAID] : [])).filter(rec))];
      const rawRecords = ids.length ? await get(BILLING_MEMBERSHIPS_TABLE, ids, billFields) : [];
      // Two-sided payer check: if Billing_Memberships.payer is populated, require at least one signed-in guardian to be listed as payer.
      const records = rawRecords.filter((r) => {
        const payers = Array.isArray(r.fields?.[BILL_PAYER_FIELD]) ? r.fields[BILL_PAYER_FIELD].filter(rec) : [];
        return !payers.length || payers.some((pid) => guardianSet.has(pid));
      });
      const names = new Map((children || []).map((c) => [c.id, c.firstName]));
      const value = { ok: true, memberships: sortMemberships(records.map((r) => publicMembership(r, names))) };
      cache.set(familyKey, { at: now(), value });
      return value;
    },
  };
}

/** Dev / tests: a made-up membership for the paying guardian's children (no Airtable). Non-paying guardians see none. */
export function memoryBillingReader({ directory = null } = {}) {
  return {
    name: 'memory',
    async forFamily(_familyKey, gids, children) {
      if (directory?.isBillingPayer && !(await directory.isBillingPayer(gids || []))) {
        return { ok: true, memberships: [], sample: true };
      }
      const kids = (children || []).slice(0, 2);
      if (!kids.length) return { ok: true, memberships: [] };
      const names = new Map(kids.map((c) => [c.id, c.firstName]));
      const r = { fields: { [BILL.statusApp]: 'Active', [BILL.monthlyRate]: 142, [BILL.weekType]: '1x/week', [BILL.startDate]: '2025-09-02',
        [BILL.members]: kids.map((c) => c.id), [BILL.classes]: ['Tue 4pm Samurai Squad'], [BILL.discountType]: kids.length > 1 ? ['Sibling 20%'] : [],
        [BILL.billingSystem]: 'Spark', [BILL.nextChargeDate]: '2026-12-02', [BILL.nextChargeAmount]: 142, [BILL.lastPaid]: '2026-11-02' } };
      return { ok: true, memberships: [publicMembership(r, names)], sample: true };
    },
  };
}
