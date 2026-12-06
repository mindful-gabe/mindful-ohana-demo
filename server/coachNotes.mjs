// v1.12.x (Gabe t266u, 18 Nov 2026 5:14 PM HST): "I see that the coach notes are read only here for now... get everything
// away from read only". Coaches add notes from Coach view. The app ONLY ever writes two existing free-text fields, by ID:
//   Current_Attendances.in_class_coach_notes  fldDemoGjgsXRgsSf  (this class / this day)
//   Students.notes_about_student             fldDemoLlvEhlIoaE  (the student's file)
// Each note is ADDED ON TOP with the time (HST) and the coach's name; the earlier text is kept underneath, unchanged
// (same newest-first "\n---\n" layout the when_record_coach_note_updated automation already uses on the CA field).
// Read-only: admin_notes_to_coach_for_review_during_attendance (lookup fldDemoJhKUZyiBcp on CA).
// Never written here: record_coach_note (the single select that fires wflDemoZceliMRCoQ), attendance_code, present/absent.
//
// Live-base check (18 Nov 2026, read only): no Airtable automation triggers on either field (51 automations, 44 on), and
// Zapier Bot's 12:50 PM sweep found no ON zap with an Airtable trigger. Nothing outbound fires from a note.
// Flag MIMA_COACH_NOTES: on unless =0 (TEST and LIVE).
export const NOTE_FIELDS = Object.freeze({ row: 'fldDemoGjgsXRgsSf', student: 'fldDemoLlvEhlIoaE' });
export const ADMIN_NOTES_LOOKUP = 'fldDemoJhKUZyiBcp';
/** For the one-schema map (server/airtableSchema.mjs). */
export const COACH_NOTE_FIELDS = Object.freeze({ adminLookup: ADMIN_NOTES_LOOKUP }); // row/student IDs are already mapped (ABSENCE_NOTE_FIELDS.coachNotes, NEW_STUDENT.notes)
export const NOTE_SEPARATOR = '\n---\n';
export const NOTE_TEXT_MAX = 1000;
/** Airtable long text holds 100,000 characters; refuse to grow a field past this (an admin should tidy it). */
export const NOTE_FIELD_MAX = 90_000;

export function coachNotesEnabled(env = {}) {
  const v = String(env.MIMA_COACH_NOTES ?? '').trim().toLowerCase();
  return !(v === '0' || v === 'off' || v === 'false');
}

/** "11/18/26 5:32 PM" in the studio time zone. */
export function noteStamp(nowMs, tz = 'Pacific/Honolulu') {
  const d = new Date(nowMs);
  const date = new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'numeric', day: 'numeric', year: '2-digit' }).format(d);
  const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d);
  const zone = tz === 'Pacific/Honolulu' ? ' HST' : '';
  return `${date} ${time}${zone}`;
}

/** Clean the coach's text: trim, collapse 3+ blank lines, no separator lines (they'd split history). */
export function cleanNoteText(t) {
  if (typeof t !== 'string') return '';
  return t
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => (/^\s*-{3,}\s*$/.test(l) ? '—' : l.replace(/\s+$/, '')))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** "[11/18/26 5:32 PM HST · Coach Gabe] text" */
export function noteEntry(text, who, nowMs, tz) {
  return `[${noteStamp(nowMs, tz)} · ${who}] ${text}`;
}

/** New field value: the entry on top, the old text kept exactly underneath. */
export function prependNote(oldValue, entry) {
  const old = typeof oldValue === 'string' ? oldValue : '';
  return old.trim() ? `${entry}${NOTE_SEPARATOR}${old}` : entry;
}

/** The body the Airtable client accepts for a note write: exactly one note field for that table, a string, typecast off. */
export function isNoteWriteBody(body, field) {
  if (!body || typeof body !== 'object' || body.typecast !== false) return false;
  const keys = Object.keys(body.fields || {});
  return keys.length === 1 && keys[0] === field && typeof body.fields[field] === 'string' && body.fields[field].length <= NOTE_FIELD_MAX + NOTE_TEXT_MAX + 200;
}

/** Validates POST /api/attendance/:id/notes. Returns { ok, scope, text, requestId } or { ok:false, error }. */
export function noteFromBody(body) {
  const allowed = ['scope', 'text', 'requestId'];
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => !allowed.includes(k))) return { ok: false, error: 'bad_request' };
  const scope = body.scope === 'student' ? 'student' : body.scope === 'row' ? 'row' : null;
  const text = cleanNoteText(body.text);
  const requestId = typeof body.requestId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(body.requestId) ? body.requestId : null;
  if (!scope || !requestId) return { ok: false, error: 'bad_request' };
  if (!text) return { ok: false, error: 'empty' };
  if (text.length > NOTE_TEXT_MAX) return { ok: false, error: 'too_long' };
  return { ok: true, scope, text, requestId };
}

export const NOTE_ERROR_TEXT = Object.freeze({
  empty: 'Type a note first.',
  too_long: `Notes are up to ${NOTE_TEXT_MAX} characters.`,
  field_full: 'This notes field is very long already. Ask Admin to tidy it in Airtable, then try again.',
  no_student: 'This row has no student linked, so there is no student file to add to. Use "This class" instead.',
  bad_request: 'That note could not be saved.',
});
