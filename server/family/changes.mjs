// Profile change requests (Gabe t281u): every change a parent asks for goes to ONE queue and Renee approves or declines it.
// No risk tiers. This file owns (1) the WRITE ALLOWLIST (the only Airtable fields the apply step may ever touch),
// (2) validation of a requested change (before value always read from the directory, never trusted from the browser),
// (3) the Airtable applier: a single PATCH of exactly one field on exactly one record, no typecast, no create, no delete.
import { AT } from './directory.mjs';
import { last10, maskEmail, maskPhone, toE164US } from './otp.mjs';
import { RequestError } from './requests.mjs';

/** key -> { kind: guardian|student, table, field, label, type }. This table lists the allowed field writes. */
export const WRITE_FIELDS = Object.freeze({
  'guardian.firstName': Object.freeze({ kind: 'guardian', table: AT.guardians, tableName: 'Guardians', field: AT.G.first, fieldName: 'first_name', label: 'First name', type: 'name' }),
  'guardian.lastName': Object.freeze({ kind: 'guardian', table: AT.guardians, tableName: 'Guardians', field: AT.G.last, fieldName: 'last_name', label: 'Last name', type: 'name' }),
  'guardian.email': Object.freeze({ kind: 'guardian', table: AT.guardians, tableName: 'Guardians', field: AT.G.email, fieldName: 'email', label: 'Email', type: 'email' }),
  'guardian.phone': Object.freeze({ kind: 'guardian', table: AT.guardians, tableName: 'Guardians', field: AT.G.phone, fieldName: 'phone', label: 'Mobile phone', type: 'phone' }),
  'guardian.smsPromos': Object.freeze({ kind: 'guardian', table: AT.guardians, tableName: 'Guardians', field: AT.G.smsPromos, fieldName: 'sms promos opt-in', label: 'Studio news & offers by text', type: 'yesno' }),
  'guardian.smsSurveys': Object.freeze({ kind: 'guardian', table: AT.guardians, tableName: 'Guardians', field: AT.G.smsSurveys, fieldName: 'sms surveys opt-in', label: 'Surveys & member support by text', type: 'yesno' }),
  // Internal only (never requestable): the audit line for an email or phone change.
  'guardian.adminNotes': Object.freeze({ kind: 'guardian', table: AT.guardians, tableName: 'Guardians', field: AT.G.adminNotes, fieldName: 'admin notes', label: 'Admin notes', type: 'notes', internal: true }),
  'student.firstName': Object.freeze({ kind: 'student', table: AT.students, tableName: 'Students', field: AT.S.first, fieldName: 'first_name', label: 'First name', type: 'name' }),
  'student.lastName': Object.freeze({ kind: 'student', table: AT.students, tableName: 'Students', field: AT.S.last, fieldName: 'last_name', label: 'Last name', type: 'name' }),
});

const isRec = (v) => typeof v === 'string' && /^rec[A-Za-z0-9]{14}$/.test(v);
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export function fmtPhone(e164) {
  const d = last10(e164);
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/** Clean a requested new value for a field type, or throw a RequestError the parent can read. */
export function cleanValue(type, raw) {
  if (type === 'name') {
    const v = clean(raw, 40);
    if (!v || v.length < 1 || !/^[\p{L}][\p{L}\p{M} .'’-]*$/u.test(v)) throw new RequestError('bad_value', 'Names can have letters, spaces, apostrophes, periods and hyphens.');
    return v;
  }
  if (type === 'email') {
    const v = clean(raw, 120).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) throw new RequestError('bad_value', 'Enter an email address like name@example.com.');
    return v;
  }
  if (type === 'phone') {
    const e = toE164US(raw);
    if (!e) throw new RequestError('bad_value', 'Enter a 10-digit US mobile number.');
    return fmtPhone(e);
  }
  if (type === 'yesno') {
    // Only the two existing choices in Airtable (typecast is off, so nothing else could be written anyway).
    if (raw === true || raw === 'yes') return 'yes';
    if (raw === false || raw === 'no') return 'no';
    throw new RequestError('bad_value', 'Choose yes or no.');
  }
  throw new RequestError('bad_field', 'That field cannot be changed here.');
}

/** What the family (and only the family) sees for a value: contact details are masked. */
export function displayValue(type, v) {
  if (v == null || v === '') return '(blank)';
  if (type === 'email') return maskEmail(v);
  if (type === 'phone') return maskPhone(v);
  return String(v);
}

/**
 * The guardian "slots" a family sees: g1, g2... in a stable order, so no Airtable record id is ever needed by the browser.
 * profiles = directory.loadGuardianProfiles(gids).
 */
export const guardianSlots = (profiles) => [...profiles].sort((a, b) => a.id.localeCompare(b.id)).map((g, i) => ({ slot: `g${i + 1}`, ...g }));

/**
 * Validate one requested change. raw = { target: 'g1' | <student id>, field: 'firstName'|..., value }.
 * ctx = { profiles, children }. Returns { change, summary, studentId, studentName }. `before` comes from ctx, never from raw.
 */
export function validateChange(raw, ctx) {
  const target = String(raw?.target ?? '');
  const slots = guardianSlots(ctx.profiles || []);
  const g = /^g\d$/.test(target) ? slots.find((x) => x.slot === target) : null;
  const kid = !g && isRec(target) ? (ctx.children || []).find((c) => c.id === target) : null;
  if (!g && !kid) throw new RequestError('not_yours', "We couldn't find that person on your account.");
  const key = `${g ? 'guardian' : 'student'}.${String(raw?.field ?? '')}`;
  const spec = Object.prototype.hasOwnProperty.call(WRITE_FIELDS, key) ? WRITE_FIELDS[key] : null;
  if (!spec || spec.internal) throw new RequestError('bad_field', 'That field cannot be changed here.');
  const after = cleanValue(spec.type, raw?.value);
  const rec = g || kid;
  const before = spec.type === 'yesno' ? (rec[raw.field] ? 'yes' : 'no') : (rec[raw.field] ?? '') || '';
  if (String(before).trim() === after && spec.type !== 'yesno') throw new RequestError('no_change', "That's what we already have.");
  if (spec.type === 'yesno' && before === after) throw new RequestError('no_change', "That's what we already have.");
  const who = g ? `${g.firstName} ${g.lastName}`.trim() || 'Parent' : `${kid.firstName} ${kid.lastName}`.trim();
  const change = { kind: spec.kind, who, recordId: rec.id, field: raw.field, key, label: spec.label, type: spec.type, before, after };
  return {
    change,
    studentId: kid ? kid.id : null,
    studentName: kid ? who : '',
    summary: `Change ${spec.label.toLowerCase()} for ${who}: ${displayValue(spec.type, before)} -> ${displayValue(spec.type, after)}`,
  };
}

/** Re-check a stored change against the allowlist and this family. Throws if anything is off; returns the spec. */
export function checkStoredChange(r) {
  const c = r?.payload?.change;
  if (!c || c.key !== `${c.kind}.${c.field}`) throw new RequestError('bad_change', 'This request has no valid change.');
  const spec = Object.prototype.hasOwnProperty.call(WRITE_FIELDS, c.key) ? WRITE_FIELDS[c.key] : null;
  if (!spec || spec.internal || spec.kind !== c.kind || !isRec(c.recordId)) throw new RequestError('bad_change', 'This change is not on the write list.');
  if (c.kind === 'guardian' && !(r.guardianIds || []).includes(c.recordId)) throw new RequestError('bad_change', 'Guardian does not belong to this family.');
  if (c.kind === 'student' && r.studentId !== c.recordId) throw new RequestError('bad_change', 'Student does not belong to this request.');
  return { spec, value: cleanValue(spec.type, c.after) };
}

/** The family's view of a profile change request (contact values masked). */
export function publicChange(c) {
  return { label: c.label, kind: c.kind, before: displayValue(c.type, c.before), after: displayValue(c.type, c.after) };
}

const hstDate = (ms) => {
  const d = new Date(ms - 10 * 3600_000);
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCFullYear()).slice(2)}`;
};

/** Email and phone changes also prepend one audit line to Guardian admin notes in the same PATCH. */
export const NEEDS_NOTE = Object.freeze(['guardian.email', 'guardian.phone']);
export function buildNotes(c, currentNotes, approver, nowMs) {
  const what = c.key === 'guardian.email' ? 'email' : 'phone';
  const line = `${hstDate(nowMs)} family app: ${what} changed from ${c.before || '(blank)'} (approved by ${approver})`;
  return { line, value: currentNotes ? `${line}\n${currentNotes}` : line };
}

/** Digits only, leading country code 1 dropped: '808-555-0123', '(808) 555-0123' and '+1 808 555 0123' are the same number. */
export const phoneDigits = (v) => {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length === 11 && d[0] === '1' ? d.slice(1) : d;
};

/** Another guardian already has this email/phone? Returns { name } of that guardian, or null. Read-only. */
export async function findDuplicate(directory, c) {
  if (c.key !== 'guardian.email' && c.key !== 'guardian.phone') return null;
  const ids = c.key === 'guardian.email' ? await directory.findGuardiansByEmail(c.after) : await directory.findGuardiansByPhone(c.after);
  const other = ids.filter((id) => id !== c.recordId);
  if (!other.length) return null;
  const profs = await directory.loadGuardianProfiles(other.slice(0, 5));
  // Phones are compared on digits only (formatting and a leading 1 ignored), whatever the directory's own matching did.
  const hit = c.key === 'guardian.phone' ? profs.find((g) => phoneDigits(g.phone) === phoneDigits(c.after)) : profs[0];
  if (!hit) return null;
  return { name: `${hit.firstName || ''} ${hit.lastName || ''}`.trim() || 'another guardian' };
}

export function memoryAuditStore() {
  const list = [];
  return { async append(e) { list.push(structuredClone(e)); }, async list() { return structuredClone(list); } };
}
export function blobsAuditStore(getStore, gym) {
  const store = getStore({ name: 'family-audit', consistency: 'strong' });
  return {
    async append(e) { await store.setJSON(`${gym}/${e.at}-${e.requestId}`, e); },
    async list() {
      const { blobs } = await store.list({ prefix: `${gym}/` });
      const out = [];
      for (const b of blobs.slice(-300)) { const r = await store.get(b.key, { type: 'json' }); if (r) out.push(r); }
      return out;
    },
  };
}

/**
 * Airtable applier. The ONLY write in the family app. PATCH one record, one allowlisted field (plus the admin-notes audit line
 * for email/phone), typecast OFF. Needs a write token that lives only in the server environment (FAMILY_AIRTABLE_WRITE_TOKEN).
 */
export function createChangeApplier({ baseId, token, fetchImpl = globalThis.fetch }) {
  if (!/^app[A-Za-z0-9]{14}$/.test(baseId || '') || !token) return null;
  return {
    name: 'airtable-patch',
    async apply(c, extra = {}) {
      const { spec, value } = checkStoredChange({ payload: { change: c }, guardianIds: [c.recordId], studentId: c.recordId });
      const fields = { [spec.field]: value };
      if (NEEDS_NOTE.includes(c.key)) {
        // extra.notes may be a function: it is called right before the PATCH so the note is prepended to the FRESHEST admin notes.
        const notes = typeof extra.notes === 'function' ? await extra.notes() : extra.notes;
        if (typeof notes !== 'string' || !notes) throw new RequestError('bad_change', 'The audit note is required for this change.');
        fields[AT.G.adminNotes] = notes;
      }
      const res = await fetchImpl(`https://api.airtable.com/v0/${baseId}/${spec.table}/${c.recordId}`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ fields, typecast: false }),
      });
      if (!res.ok) return { ok: false, status: res.status };
      return { ok: true };
    },
  };
}
