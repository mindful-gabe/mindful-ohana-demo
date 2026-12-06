// t292 (Gabe t292u, 19 Nov 2026): "Suggest as…" from Coach-mode Student details (and Add student) files a suggestion for
// Renee (Admin). It NEVER creates an Enrollment and never writes Airtable: suggestions live only in the server's Netlify Blobs
// store (the same store as ratings / Move of the Day), key `suggestions` (newest last, last 500 kept).
//   POST /api/enrollment-suggestions  (iPad session + coach session X-Coach-Token)  -> { id, status: 'queued', duplicate? }
//   GET  /api/enrollment-suggestions  (iPad session + ADMIN session in X-Coach-Token) -> EnrollmentSuggestion[] newest first
// Dedupe: the same clientRequestId returns the first id; the same student + class + proposedDetail within 7 days returns the
// existing one with duplicate: true. No phones are stored for existing students; a new student's guardian phone is not
// accepted here (Add student files those through the normal new-student path).
import { isRecId } from './mapping.mjs';

export const SUGGESTIONS_PATH = '/api/enrollment-suggestions';
const KEY = 'suggestions';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const REQ = /^[A-Za-z0-9_-]{6,64}$/;
export const SUGGEST_DEDUPE_MS = 7 * 24 * 60 * 60 * 1000;

/** What a suggestion may propose: the Enrollments.status names (Coach view) and the Add-student attendance types. */
export const SUGGEST_PROPOSALS = Object.freeze([
  'Enrolled!',
  'Junior Assistant',
  'Assistant',
  'Coaching Staff',
  // v1.14: from a family message in the end-of-day review (staff set the real status by hand).
  'On break',
  'Cancelling Soon',
  'Make Up',
  'Trial',
  'Drop In',
  'Regular',
  'New To Class',
  'Observing',
  'See Coach Note',
  'Parent Enrollment',
  'Assisting',
]);
const ALLOWED_KEYS = ['classId', 'date', 'proposedDetail', 'studentId', 'newStudent', 'source', 'notes', 'clientRequestId', 'studentName', 'classLabel', 'label'];

const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const hasFieldId = (v) => /\bfld[A-Za-z0-9]{14}\b/.test(v);

/** Validate a POST body. Returns the stored shape, or throws { code }. */
export function suggestionFromBody(body) {
  const bad = (code) => Object.assign(new Error(code), { code });
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('bad_request');
  for (const k of Object.keys(body)) if (!ALLOWED_KEYS.includes(k)) throw bad('field_not_allowed');
  if (!isRecId(body.classId) || !DAY.test(String(body.date || ''))) throw bad('bad_request');
  if (!SUGGEST_PROPOSALS.includes(body.proposedDetail)) throw bad('field_not_allowed');
  if (!REQ.test(String(body.clientRequestId || ''))) throw bad('bad_request');
  if (body.source !== 'coach-view' && body.source !== 'add-student') throw bad('bad_request');
  const studentId = body.studentId == null ? null : body.studentId;
  if (studentId !== null && !isRecId(studentId)) throw bad('bad_request');
  let newStudent = null;
  if (body.newStudent != null) {
    const n = body.newStudent;
    if (typeof n !== 'object' || Array.isArray(n)) throw bad('bad_request');
    // Only the names; never a phone in this store.
    newStudent = { fullName: clean(n.fullName, 80), guardianName: clean(n.guardianName, 80), guardianPhone: '' };
    if (!newStudent.fullName) throw bad('bad_request');
  }
  if (!studentId && !newStudent) throw bad('student_required');
  const out = {
    classId: body.classId,
    date: body.date,
    proposedDetail: body.proposedDetail,
    studentId,
    newStudent,
    source: body.source,
    notes: clean(body.notes, 400),
    clientRequestId: body.clientRequestId,
    studentName: clean(body.studentName, 80) || newStudent?.fullName || 'Unknown',
    classLabel: clean(body.classLabel, 80) || 'Unknown class',
    label: clean(body.label, 60),
  };
  if ([out.notes, out.studentName, out.classLabel, out.label].some(hasFieldId)) throw bad('field_not_allowed');
  return out;
}

export function createSuggestionRoutes(cfg, { store, now = () => Date.now(), randomId }) {
  const load = async () => {
    const v = await store.get(KEY);
    return Array.isArray(v) ? v : [];
  };
  return async function route(req, url, { method, json, note, readBody, coachSession, reviewerSession }) {
    if (url.search) return note('bad_query', 400);
    const c = coachSession();
    if (method === 'GET') {
      if (!c || c.r !== 'admin') return note('no_admin_session', 403);
      return json(200, [...(await load())].reverse());
    }
    if (method !== 'POST') return note('method', 405);
    if (!c) return note('no_coach_session', 403);
    const body = await readBody(req, 4096);
    let s;
    try {
      s = suggestionFromBody(body);
    } catch (e) {
      return json(400, { error: e.code || 'bad_request', message: 'That suggestion could not be filed. Nothing was saved.' });
    }
    const list = await load();
    const t = now();
    const same = list.find((x) => x.clientRequestId === s.clientRequestId);
    if (same) return json(200, { id: same.id, status: 'queued', duplicate: true });
    const who = s.studentId || s.newStudent?.fullName?.toLowerCase();
    const dup = list.find(
      (x) => (x.studentId || x.newStudent?.fullName?.toLowerCase()) === who && x.classId === s.classId && x.proposedDetail === s.proposedDetail && t - Date.parse(x.requestedAt) < SUGGEST_DEDUPE_MS,
    );
    if (dup) return json(200, { id: dup.id, status: 'queued', duplicate: true });
    const rev = reviewerSession ? await reviewerSession() : null;
    const entry = { ...s, id: randomId('sug'), gymId: cfg.gymId, requestedAt: new Date(t).toISOString(), status: 'queued', by: rev?.who?.first ?? rev?.who?.title ?? rev?.who?.key ?? `${c.r} session` };
    await store.set(KEY, [...list, entry].slice(-500));
    return json(201, { id: entry.id, status: 'queued' });
  };
}
