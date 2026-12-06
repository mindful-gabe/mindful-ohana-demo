// v1.9.1: Office writes Renee's follow-up marks to FIVE existing Students fields.
// OFF unless MIMA_OFFICE_WRITES=1 (both profiles).
// Every write is logged first (before + after values) so it can be undone; the note field is only ever APPENDED to.
import { flagOn } from './flagDefaults.mjs';
import { OFFICE_STU } from './office.mjs';

/** The only Students fields Office may PATCH. Nothing else, never attendance_code. */
export const OFFICE_WRITE_FIELDS = Object.freeze({
  lastActionOn: OFFICE_STU.lastActionOn, // last_action_taken_on (dateTime)
  recordAction: OFFICE_STU.recordAction, // record_action (single select, existing choices only)
  commNote: OFFICE_STU.commNote, // note_to_record_regarding_communications_(actions)_with_guardian (append only)
  actionNeeded: OFFICE_STU.actionNeeded, // action_needed (long text)
  actionNeededBy: OFFICE_STU.actionNeededBy, // action_needed_by (date)
});
export const OFFICE_WRITE_FIELD_IDS = Object.freeze(Object.values(OFFICE_WRITE_FIELDS));

/** The existing record_action choices (live base, read 18 Nov 2026). typecast stays off, so nothing new is created. */
export const RECORD_ACTIONS = Object.freeze([
  'Talked To By Phone',
  "Called - Didn't Leave Voicemail",
  'Left Voice Message',
  'Talked To In Person',
  'Record Note',
  'Sent SMS text message',
  'SMS text message conversation',
  'Action Recorded',
]);

// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function officeWritesEnabled(env) {
  return flagOn(env, 'MIMA_OFFICE_WRITES', false);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const clean = (s, n) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);

/** "2026-11-18" -> "11/18/2026" (how the note field already reads). */
function mdy(d) {
  const [y, m, dd] = d.split('-');
  return `${m}/${dd}/${y}`;
}

/**
 * Body -> validated action, or null. Body: { requestId, recordAction?, note?, actionNeeded?, actionNeededBy?, by? }.
 * actionNeeded / actionNeededBy may be '' (clear). At least one of recordAction / note must be present.
 */
export function parseOfficeAction(body) {
  const allowed = ['requestId', 'recordAction', 'note', 'actionNeeded', 'actionNeededBy', 'by'];
  if (!body || typeof body !== 'object' || Object.keys(body).some((k) => !allowed.includes(k))) return null;
  const requestId = typeof body.requestId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(body.requestId) ? body.requestId : null;
  if (!requestId) return null;
  const out = { requestId };
  if (body.recordAction !== undefined) {
    if (!RECORD_ACTIONS.includes(body.recordAction)) return null;
    out.recordAction = body.recordAction;
  }
  if (body.note !== undefined) {
    if (typeof body.note !== 'string') return null;
    const n = clean(body.note, 500);
    if (n) out.note = n;
  }
  if (body.actionNeeded !== undefined) {
    if (typeof body.actionNeeded !== 'string') return null;
    out.actionNeeded = clean(body.actionNeeded, 500);
  }
  if (body.actionNeededBy !== undefined) {
    if (typeof body.actionNeededBy !== 'string' || (body.actionNeededBy && !ISO_DATE.test(body.actionNeededBy))) return null;
    out.actionNeededBy = body.actionNeededBy;
  }
  if (body.by !== undefined) {
    if (typeof body.by !== 'string' || !/^[A-Za-z][A-Za-z .'-]{0,29}$/.test(body.by.trim())) return null;
    out.by = body.by.trim();
  }
  if (!out.recordAction && !out.note) return null;
  return out;
}

/** The five fields as they are now (before), from a Students record. */
export function officeBefore(rec) {
  const f = rec?.fields || {};
  const out = {};
  for (const id of OFFICE_WRITE_FIELD_IDS) out[id] = f[id] === undefined ? null : f[id];
  return out;
}

/** before + action -> the PATCH fields (note appended, never replaced). */
export function officePatchFields(before, action, { nowIso, todayHst }) {
  const F = OFFICE_WRITE_FIELDS;
  const fields = { [F.lastActionOn]: nowIso };
  if (action.recordAction) fields[F.recordAction] = action.recordAction;
  if (action.note) {
    const who = action.by ? `${action.by} (Admin)` : 'Admin'; // v1.14.64: "Admin" everywhere
    const line = `${mdy(todayHst)} ${who}: ${action.recordAction ? `${action.recordAction}. ` : ''}${action.note}`;
    const prev = typeof before[F.commNote] === 'string' ? before[F.commNote].replace(/\s+$/, '') : '';
    fields[F.commNote] = prev ? `${prev}\n${line}` : line;
  }
  if (action.actionNeeded !== undefined) fields[F.actionNeeded] = action.actionNeeded || null;
  if (action.actionNeededBy !== undefined) fields[F.actionNeededBy] = action.actionNeededBy || null;
  for (const k of Object.keys(fields)) if (!OFFICE_WRITE_FIELD_IDS.includes(k)) throw new Error('field_not_allowed');
  return fields;
}

/** Undo = the "before" values for exactly the fields that write changed (only if nobody changed them since). */
export function officeUndoFields(entry, current) {
  const fields = {};
  const changed = [];
  for (const k of Object.keys(entry.after || {})) {
    if (!OFFICE_WRITE_FIELD_IDS.includes(k)) continue;
    const now = current?.fields?.[k] ?? null;
    if (k !== OFFICE_WRITE_FIELDS.lastActionOn && !same(now, entry.after[k])) changed.push(k);
    fields[k] = entry.before?.[k] ?? null;
  }
  return { fields, changed };
}
function same(a, b) {
  const n = (v) => {
    if (v == null || v === '') return null;
    if (typeof v !== 'string') return v;
    const t = v.replace(/\s+$/, '');
    return /^\d{4}-\d{2}-\d{2}$/.test(t.slice(0, 10)) && t.length <= 24 ? t.slice(0, 10) : t;
  };
  return JSON.stringify(n(a)) === JSON.stringify(n(b));
}
