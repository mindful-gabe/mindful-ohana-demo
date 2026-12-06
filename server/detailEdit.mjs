// t292 (Gabe t292u, 19 Nov 2026): the attendance-type pills in Coach-mode Student details are clickable.
//   GET  /api/detail-edit                       -> { enabled, options }            (iPad session; read only)
//   POST /api/attendance/:id/detail { detail }  -> the updated RosterRow           (coach session AND personal coach PIN)
// The write sets ONLY Current_Attendances.attendance_detail (fldDemorSfWeITcDx) on ONE record, typecast off, to one of the
// allowlisted option names below. Never attendance_code, present_yes_no, absent_yes_no, enrollment_linked, the role
// select (fldDemorwnnKrMePt) or anything in NEVER_WRITE. The row is re-read first: a future date, a row linked to the
// placeholder student, or a row already "Hidden by Coach" is refused. Each change is audited in Blobs
// `detaillog:<HST date>` (time, row id, student id, before, after, coach key; no PINs, no tokens).
// Flag MIMA_DETAIL_EDIT: OFF by default on every site (only =1 turns it on).
import { flagOn } from './flagDefaults.mjs';
import { DETAIL_FIELD, HIDE_DETAIL, NEVER_WRITE, PayloadError, isRecId } from './mapping.mjs';

export const DETAIL_EDIT_STATUS_PATH = '/api/detail-edit';
export const DETAIL_EDIT_PATH = /^\/api\/attendance\/([^/]+)\/detail$/;

/** Main row + More row of the Coach-mode pills (src/domain/attendanceDetail.ts DETAIL_EDIT_OPTIONS must equal this). */
export const DETAIL_EDIT_MAIN = Object.freeze(['Regular', 'Make Up', 'Trial', 'Drop In', 'Assisting', 'Coach']);
export const DETAIL_EDIT_MORE = Object.freeze(['Junior Assistant', 'Assistant', 'Coaching Staff', 'New To Class', 'Observing', 'See Coach Note', 'Parent Enrollment']);
export const DETAIL_EDIT_OPTIONS = Object.freeze([...DETAIL_EDIT_MAIN, ...DETAIL_EDIT_MORE]);

const PLACEHOLDER_STUDENT_ID = 'recDemoADzdQshCgM';

/** OFF unless MIMA_DETAIL_EDIT is 1 / on / true (TEST and LIVE alike). */
// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function detailEditEnabled(env = {}) {
  return flagOn(env, 'MIMA_DETAIL_EDIT', false);
}

/** Body -> the ONE field written. Accepts exactly { detail: <allowlisted option name> }. */
export function detailToFields(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PayloadError('bad_request', 'Body must be a JSON object.');
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'detail' || typeof body.detail !== 'string' || !DETAIL_EDIT_OPTIONS.includes(body.detail)) {
    throw new PayloadError('field_not_allowed', 'Only { detail } with an allowed attendance type is accepted.');
  }
  const fields = { [DETAIL_FIELD]: body.detail };
  for (const k of Object.keys(fields)) if (NEVER_WRITE.includes(k)) throw new PayloadError('field_not_allowed', k);
  return fields;
}

const nameOf = (v) => {
  const x = Array.isArray(v) ? v[0] : v;
  if (x && typeof x === 'object' && 'name' in x) return String(x.name);
  return typeof x === 'string' ? x : null;
};
const linkIds = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === 'object' && x ? x.id : x)).filter((x) => typeof x === 'string') : []);

/**
 * deps: client (getRecord, setAttendanceDetail), store (Blobs), now, fields (the roster field map), todayHst(), toRow(rec, date).
 */
export function createDetailEditRoutes(cfg, { client, store, fields: FIELDS, todayHst, toRow, now = () => Date.now() }) {
  const logKey = (date) => `detaillog:${date}`;
  return async function route(req, url, { method, path, json, note, readBody, coachSession, reviewerSession }) {
    if (path === DETAIL_EDIT_STATUS_PATH) {
      if (method !== 'GET') return note('method', 405);
      if (url.search) return note('bad_query', 400);
      return json(200, { enabled: !!cfg.detailEdit, options: DETAIL_EDIT_OPTIONS });
    }
    const m = DETAIL_EDIT_PATH.exec(path);
    if (!m) return note('route', 404);
    if (method !== 'POST') return note('method', 405);
    const id = decodeURIComponent(m[1]);
    if (!isRecId(id) || url.search) return note('bad_id', 400);
    if (!cfg.detailEdit) return json(404, { error: 'detail_edit_off', message: 'Changing the attendance type is not turned on yet. Nothing changed.' });
    if (!coachSession()) return note('no_coach_session', 403);
    // Like texting: the shared coach PIN alone is not enough; the coach's personal PIN says who changed it.
    const rev = await reviewerSession();
    if (!rev) return json(403, { error: 'personal_pin_required', message: 'Changing the attendance type needs your personal coach PIN. Nothing changed.' });
    const body = await readBody(req);
    try {
      detailToFields(body);
    } catch (e) {
      return json(400, { error: e.code === 'bad_request' ? 'bad_request' : 'field_not_allowed', message: 'That attendance type is not allowed here. Nothing changed.' });
    }
    // Re-read the row before the write.
    const cur = await client.getRecord(id);
    const f = cur?.fields || {};
    const date = typeof f[FIELDS.date] === 'string' ? String(f[FIELDS.date]).slice(0, 10) : '';
    if (!date) return json(409, { error: 'no_date', message: 'This row has no date. Nothing changed.' });
    if (date > todayHst()) return json(400, { error: 'future_date', message: 'Planned rosters are view-only. Nothing changed.' });
    const students = linkIds(f[FIELDS.student]);
    if (students.includes(PLACEHOLDER_STUDENT_ID)) return json(409, { error: 'placeholder', message: 'This card is still a placeholder booking. Link the student first. Nothing changed.' });
    const before = nameOf(f[FIELDS.detail]);
    if (before === HIDE_DETAIL) return json(409, { error: 'hidden', message: 'This row is hidden from the roster. Nothing changed.' });
    if (before === body.detail) return json(200, { ...toRow(cur, date), unchanged: true });
    const rec = await client.setAttendanceDetail(id, body.detail);
    const at = new Date(now()).toISOString();
    const day = todayHst();
    const prev = (await store.get(logKey(day))) || [];
    await store.set(logKey(day), [...(Array.isArray(prev) ? prev : []), { at, rowId: id, studentId: students[0] ?? null, before, after: body.detail, by: rev.who?.key ?? rev.s ?? 'coach' }].slice(-1000));
    return json(200, toRow(rec, date));
  };
}
