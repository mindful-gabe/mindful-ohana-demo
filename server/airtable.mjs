// v1.5.2-dev TEST hookup: tiny Airtable REST client with the live-base guard on EVERY call
// and a serial rate limiter (default 4 req/s, never above 4.5; Airtable's limit is 5).
import { assertBaseForStudio, redact } from './config.mjs';
import { ENROLL_FIELDS, enrollmentWriteScope, isEnrollmentWriteBody } from './enrollmentRules.mjs';
import { createTranslator } from './airtableMap.mjs';
import { NOTES_TO_RENEE_TABLE, NTK, NTK_FORMULA, OFFICE_FORMULA, OFFICE_STU } from './office.mjs';
import { OFFICE_WRITE_FIELD_IDS } from './officeWrites.mjs';
import { ADMIN_NOTES_LOOKUP, isNoteWriteBody, NOTE_FIELDS } from './coachNotes.mjs';
import { BILLING_MEMBERSHIPS_TABLE, BM, BM_ENR, BM_ENR_FORMULA, BM_FORMULA, BM_GUA, BM_STU } from './memberships.mjs';
import { GUARDIAN_1, GUARDIAN_EMAIL_FIELD } from './placeholderConvert.mjs';
import { walkInHistoryFields, walkInHistoryFormula, walkInRowFields, walkInsFormula, WALKIN_ENR_FIELDS, WALKIN_STU_FIELDS } from './walkins.mjs';
import { detailToFields } from './detailEdit.mjs';
import { RET_ENR, RET_ENROLLMENTS_FORMULA, RET_STU, RET_STUDENTS_FORMULA } from './retention.mjs';
import { EVT, isUndoUntickBody, undoUntickBody, PROMO_ATT_FIELDS, PROMO_S5_FIELD, PROMO_DUE_FORMULA, PROMO_STU, PROMO_STU_FIELDS, PROMOTION_AWARD_FIELD, PROMOTION_EVENTS_TABLE, RANK, RANKS_TABLE, SOTM_FORMULA, eventsSinceFormula, monthPromotionEventsFormula, isPromotionAwardBody, isSotmCreateBody, promotionAwardBody, sotmCreateBody } from './promotions.mjs';
import { GEN_CA, GEN_ENR, GENERATOR_VIEW } from './rollingAttendance.mjs';
import { actionItemsSchemaFor, actionItemWriteKind, detailFieldIds, listFieldIds, redraftWritesAllowed, writesAllowedFor } from './actionItems.mjs';
import { PAUSE_END_DATE_FIELD, PAUSE_ENROLL_FIELDS } from './pausedChip.mjs';
import { PARENT_ENROLL_FIELDS } from './parentEnrollSearch.mjs';
import { STAFF_PROFILE_FIELDS, staffProfileOf } from './contractorClasses.mjs';
import { PICK_RANK_FIELD, PICK_START_FIELDS, ROSTER_STUDENT_FIELDS, studentFactsOf, ADMIN_REVIEW, GUARDIAN_LINKS, STUDENT_GENDER, pronounOf, PHOTO_FIELD, OLD_PHOTOS_FIELD, ATTACHMENT_UPLOAD_MAX, GUARDIANS_TABLE, NEW_GUARDIAN, NEW_STUDENT, CLASSES_TABLE, CLS, DETAIL_FIELD, ENROLLMENTS_TABLE, ENR, F, HIDE_DETAIL, WALKIN_DETAIL, HIST, HISTORICAL_TABLE, SF, SF_NAMES, ACTIVE_TYPES, STU, STUDENTS_TABLE, STUDENT_ROW_FIELDS, WALKIN, chunk, classInfoOf, dateFormula, fieldsFor, hideToFields, historicalEarliestDate, historicalFormula, historicalPresentCount, isRecId, patchToFields, recordIdFormula, rosterRatesFormula, studentRowsFormula, studentSearchFormula, studentToFields, walkInToFields, writeFieldsFor , isTaggedRow, ENROLLED_FORMULA } from './mapping.mjs';

const SF_NAME_FIELD = 'fldDemoanOklPBrtX'; // Students.name (the same field the picker reads)
const addDayIso = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export class UpstreamError extends Error {
  constructor(status, code, message, upstreamStatus) {
    super(message);
    this.status = status;
    this.code = code;
    if (typeof upstreamStatus === 'number') this.upstreamStatus = upstreamStatus;
  }
}

/** Serial limiter: at most one request start every 1000/rps ms. `sleep`/`now` are injectable for tests. */
export function createRateLimiter(rps, { now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const gap = Math.ceil(1000 / rps);
  let next = 0;
  let chain = Promise.resolve();
  return function schedule(fn) {
    const run = chain.then(async () => {
      const t = now();
      if (t < next) await sleep(next - t);
      next = Math.max(t, next) + gap;
    });
    chain = run.catch(() => {});
    return run.then(fn);
  };
}

export function createAirtableClient(cfg, { fetchImpl = globalThis.fetch, limiter, log = () => {}, allowAdminReads = false } = {}) {
  const schedule = limiter ?? createRateLimiter(cfg.rps);
  const FIELDS = cfg.fields ? fieldsFor(cfg.fields.absent) : F;
  const TAG = cfg.fields?.tagged || null; // v1.14.18: CLEANUP's tagged_for_deletion checkbox (LIVE + the TEST duplicate); null = base without the field
  const WRITE = writeFieldsFor(FIELDS.absent);
  const root = 'https://api.airtable.com/v0';
  // Platform phase 4: another studio's IDs (null for MiMA: requests go out exactly as built). Non-enumerable on cfg.
  const tx = createTranslator(cfg.airtableMap);

  /**
   * The only other tables, READ only. v1.7.0: Students (picker + ID check), Classes (ID check).
   * v1.7.4: also Enrollments (My classes) and Historical_Attendances (lifetime total). Never written.
   */
  // v1.14.64: this base's Action Items table (LIVE: the new one; TEST: the older one) is READ only, plus one close write.
  const ACTION_ITEMS = actionItemsSchemaFor(cfg.profile || 'test');
  const READ_TABLES = new Set([ACTION_ITEMS.table, STUDENTS_TABLE, CLASSES_TABLE, ENROLLMENTS_TABLE, HISTORICAL_TABLE, GUARDIANS_TABLE, NOTES_TO_RENEE_TABLE, BILLING_MEMBERSHIPS_TABLE, RANKS_TABLE, PROMOTION_EVENTS_TABLE]); // v1.10.0: Ranks + Rank_Promotion_Events read (Promotions) // v1.9.4: Billing_Memberships read (Office > Memberships) // v1.9.0: Notes_To_Renee read (Office) // v1.8.0: Guardians read (names + phones for proposed texts)
  async function request(method, pathAndQuery, body, table = cfg.table, enrollmentRestore = false) {
    // Checked again on every call, not just at start-up.
    const baseId = assertBaseForStudio(cfg.baseId, cfg.profile || 'test', cfg.airtableMap);
    // v1.7.8: the only writes outside Current_Attendances are CREATES (POST, no record path) on Students and
    // Guardians, from Add student -> new student. No PATCH/DELETE there, ever.
    const newStudentCreate = method === 'POST' && pathAndQuery === '' && (table === STUDENTS_TABLE || table === GUARDIANS_TABLE);
    // v1.9.1: the ONE Students update: Office's five follow-up fields, only with MIMA_OFFICE_WRITES=1.
    const officeWrite =
      method === 'PATCH' &&
      table === STUDENTS_TABLE &&
      cfg.officeWrites === true &&
      /^\/rec[A-Za-z0-9]{14}$/.test(pathAndQuery) &&
      body?.typecast === false &&
      Object.keys(body?.fields || {}).length > 0 &&
      Object.keys(body.fields).every((k) => OFFICE_WRITE_FIELD_IDS.includes(k));
    // v1.12.x (Gabe t266u): coach notes. Exactly ONE free-text notes field per PATCH, by field ID, typecast off:
    // in_class_coach_notes on Current_Attendances, or notes_about_student on Students. Only with MIMA_COACH_NOTES on.
    const enrollmentWrite = enrollmentWriteScope(cfg) && table === ENROLLMENTS_TABLE &&
      ((method === 'POST' && pathAndQuery === '' && isEnrollmentWriteBody(body, { create: true })) ||
       (method === 'PATCH' && /^\/rec[A-Za-z0-9]{14}$/.test(pathAndQuery) && isEnrollmentWriteBody(body, { restore: enrollmentRestore })));
    const notesWrite =
      method === 'PATCH' &&
      cfg.coachNotes === true &&
      /^\/rec[A-Za-z0-9]{14}$/.test(pathAndQuery) &&
      ((table === cfg.table && isNoteWriteBody(body, NOTE_FIELDS.row)) || (table === STUDENTS_TABLE && isNoteWriteBody(body, NOTE_FIELDS.student)));
    // v1.10.0: the promoted? tick (one field, true only) and the SOTM create (three fields) use the separate write token.
    const promotionWrite = method === 'PATCH' && table === cfg.table && /^\/rec[A-Za-z0-9]{14}$/.test(pathAndQuery) && isPromotionAwardBody(body);
    const sotmCreate = method === 'POST' && pathAndQuery === '' && table === PROMOTION_EVENTS_TABLE && cfg.sotmWrites === true && isSotmCreateBody(body);
    // v1.10.7: the ONE undo write: promoted? = false on one Current_Attendances row (flag-gated). N1a/N1b do the rest.
    const undoWrite = method === 'PATCH' && table === cfg.table && /^\/rec[A-Za-z0-9]{14}$/.test(pathAndQuery) && isUndoUntickBody(body);
    if (undoWrite && cfg.promotionUndo !== true) throw new UpstreamError(403, 'promotion_undo_off', 'Promotion undo is off.');
    if (promotionWrite && cfg.promotionWrites !== true) throw new UpstreamError(403, 'promotion_writes_off', 'Promotion writes are off.');
    // Any other body touching promoted? on the attendance table is refused (e.g. an untick).
    if (table === cfg.table && method !== 'GET' && !promotionWrite && !undoWrite && body?.fields && PROMOTION_AWARD_FIELD in body.fields) throw new UpstreamError(400, 'field_not_allowed', 'promoted?');
    if (table === PROMOTION_EVENTS_TABLE && method !== 'GET' && !sotmCreate) throw new UpstreamError(400, 'table_not_allowed', 'Only the SOTM create on Rank_Promotion_Events.');
    // v1.14.67: Action Items writes = allowlisted PATCH bodies on ONE record of the site's own table, with
    // MIMA_ACTION_ITEMS_WRITES exactly "1" on that profile + base (see writesAllowedFor).
    // Redraft kinds stay TEST only. Never POST / DELETE there.
    const actionItemWrite = method === 'PATCH' && table === ACTION_ITEMS.table && /^\/rec[A-Za-z0-9]{14}$/.test(pathAndQuery) && actionItemWriteKind(body, ACTION_ITEMS) !== null;
    if (table === ACTION_ITEMS.table && method !== 'GET' && !actionItemWrite) throw new UpstreamError(400, 'field_not_allowed', 'Not an allowed Action Items change.');
    if (actionItemWrite && !writesAllowedFor(cfg, ACTION_ITEMS)) throw new UpstreamError(403, 'action_items_writes_off', 'Action item writes are off.');
    // v1.14.93: writing the reply + AI chat log (a redraft) also needs MIMA_ACTION_ITEMS_REDRAFT
    if (actionItemWrite && ['redraft', 'redraft-result'].includes(actionItemWriteKind(body, ACTION_ITEMS)) && !redraftWritesAllowed(cfg, ACTION_ITEMS)) throw new UpstreamError(403, 'action_items_redraft_off', 'Redraft is off.');
    if (actionItemWrite && actionItemWriteKind(body, ACTION_ITEMS) === 'redraft-result' && cfg.actionItemsRedraft !== true) throw new UpstreamError(403, 'action_items_redraft_off', 'Redraft is off.');
    if (table !== cfg.table && !newStudentCreate && !officeWrite && !sotmCreate && !notesWrite && !enrollmentWrite && !actionItemWrite && (method !== 'GET' || !READ_TABLES.has(table))) throw new UpstreamError(400, 'table_not_allowed', 'Only reads on Students/Classes/Enrollments/Historical_Attendances.');
    const useWriteToken = promotionWrite || sotmCreate || undoWrite;
    const token = useWriteToken ? cfg.promotionPat : cfg.pat;
    if (!token) throw new UpstreamError(403, 'no_write_token', 'No promotion write token.');
    const url = tx ? `${root}/${baseId}/${encodeURIComponent(tx.table(table))}${tx.pathAndQuery(pathAndQuery)}` : `${root}/${baseId}/${encodeURIComponent(table)}${pathAndQuery}`;
    if (tx) body = tx.body(body);
    return schedule(async () => {
      let res;
      try {
        res = await fetchImpl(url, {
          method,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch {
        throw new UpstreamError(503, 'upstream_unreachable', 'Airtable could not be reached.');
      }
      if (res.status === 429) throw new UpstreamError(503, 'rate_limited', 'Airtable rate limit; the app will retry.');
      if (!res.ok) {
        let detail = '';
        try {
          const j = await res.json();
          detail = j?.error?.type || j?.error?.message || '';
        } catch {
          /* ignore */
        }
        log(redact(`airtable ${method} ${res.status} ${detail}`, cfg));
        const status = res.status === 404 ? 404 : res.status === 422 ? 400 : 502;
        throw new UpstreamError(status, res.status === 404 ? 'not_found' : 'upstream_error', `Airtable said ${res.status}${detail ? ` (${detail})` : ''}.`, res.status);
      }
      const out = tx ? tx.response(await res.json()) : await res.json();
      // A row CLEANUP tagged for deletion does not exist for ANY read. A single
      // Current_Attendances record GET (no fields[] = every non-empty field, so a ticked tag comes back) answers "not found",
      // which also stops every write path that reads the row first (mark, hide, type, notes, promotion).
      if (method === 'GET' && TAG && table === cfg.table && /^\/rec[A-Za-z0-9]{14}/.test(pathAndQuery) && isTaggedRow(out, TAG)) {
        throw new UpstreamError(404, 'not_found', 'No such attendance record.');
      }
      return out;
    });
  }

  /** v1.8.2 / t269u: APPEND one attachment through Airtable's content API. Only main_photo and old_photos. */
  async function uploadAttachmentTo(studentId, fieldId, fileBase64, contentType, filename) {
    if (!isRecId(studentId)) throw new UpstreamError(400, 'bad_request', 'Not a student record id.');
    if (fieldId !== PHOTO_FIELD && fieldId !== OLD_PHOTOS_FIELD) throw new UpstreamError(400, 'field_not_allowed', 'Only main_photo / old_photos.');
    const baseId = assertBaseForStudio(cfg.baseId, cfg.profile || 'test', cfg.airtableMap);
    const url = `https://content.airtable.com/v0/${baseId}/${studentId}/${tx ? tx.field(fieldId) : fieldId}/uploadAttachment`;
    return schedule(async () => {
      let res;
      try {
        res = await fetchImpl(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${cfg.pat}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ contentType, file: fileBase64, filename }),
        });
      } catch {
        throw new UpstreamError(503, 'upstream_unreachable', 'Airtable could not be reached.');
      }
      if (res.status === 429) throw new UpstreamError(503, 'rate_limited', 'Airtable rate limit; try again.');
      if (!res.ok) {
        log(redact(`airtable photo upload ${res.status}`, cfg));
        throw new UpstreamError(res.status === 404 ? 404 : 502, res.status === 404 ? 'not_found' : 'upstream_error', `Airtable said ${res.status}.`);
      }
      const raw0 = await res.json().catch(() => ({}));
      const rec = tx ? tx.response(raw0) : raw0;
      // The append worked (res.ok). Fields may come back keyed by ID or by name; if neither, the iPad keeps its
      // local copy until the next roster load (never an error, so a retry can't add a duplicate).
      const raw = rec?.fields?.[fieldId] ?? (fieldId === PHOTO_FIELD ? rec?.fields?.main_photo : rec?.fields?.old_photos);
      const a = (Array.isArray(raw) ? raw : []).filter((x) => x && x.url).pop();
      if (!a) return { id: '', url: '', filename };
      return { id: String(a.id ?? a.url), url: String(a.url), filename: a.filename ? String(a.filename) : filename };
    });
  }

  /**
   * GET a filtered list (follows pagination, each page rate-limited). Returns { records, complete, tagged }.
   * EVERY Current_Attendances list read asks for the tag field by ID and drops
   * tagged rows here, in one place (roster, history and %, upcoming, 60-day rates, retention, walk-ins, promotions, Admin,
   * the generator). `tagged` = how many were dropped. Other tables are untouched.
   */
  async function listAll(table, formula, fieldIds, { maxPages = 10, view = null } = {}) {
    const records = [];
    const dropTagged = !!TAG && table === cfg.table;
    if (dropTagged && !fieldIds.includes(TAG)) fieldIds = [...fieldIds, TAG];
    let tagged = 0;
    let offset;
    let pages = 0;
    do {
      // Same parameter order as before (the golden request tests pin every existing URL byte for byte).
      const qs = new URLSearchParams(formula ? { filterByFormula: formula, pageSize: '100', returnFieldsByFieldId: 'true' } : { pageSize: '100', returnFieldsByFieldId: 'true' });
      if (view) qs.set('view', view); // v1.14.5: the Enrollments view the weekly generator uses
      for (const f of fieldIds) qs.append('fields[]', f);
      if (offset) qs.set('offset', offset);
      const page = await request('GET', `?${qs}`, undefined, table);
      for (const r of page.records || []) {
        if (dropTagged && isTaggedRow(r, TAG)) tagged += 1;
        else records.push(r);
      }
      offset = page.offset;
      pages += 1;
    } while (offset && pages < maxPages);
    return { records, complete: !offset, tagged };
  }

  /** v1.7.4: batch read by record ID, 25 IDs per request (OR(RECORD_ID()=…)). Every ID passes isRecId first. */
  async function readByIds(table, ids, fieldIds) {
    const ok = [...new Set((ids || []).filter(isRecId))];
    const out = [];
    for (const part of chunk(ok, 25)) {
      const { records, complete } = await listAll(table, recordIdFormula(part), fieldIds, { maxPages: 1 });
      if (allowAdminReads && !complete) throw new UpstreamError(503, 'incomplete_read', 'Incomplete Airtable ID lookup.');
      out.push(...records.filter((r) => part.includes(r.id)));
    }
    return out;
  }

  const TTL_MS = 10 * 60_000;
  /** v1.7.4: Classes info cached 10 minutes in this function instance. */
  const classCache = new Map();
  /** v1.7.4: Historical present count cached 10 minutes per student in this function instance. */
  const historyCache = new Map();
  const startCache = new Map(); // v1.10.9: roster-chip earliest Historical date
  const matchCache = new Map(); // t282u: placeholder ranking student list
  const parentEnrollCache = new Map(); // Nov 27: current Parent Enrollment records (60s cache)
  const nowMs = () => Date.now();
  /** Shared Historical read (count + earliest date), cached per student. null when the read did not finish. */
  async function loadHistory(studentId, fragment) {
    if (!isRecId(studentId) || !fragment) return null;
    const t = nowMs();
    const c = historyCache.get(studentId);
    if (c && t - c.at < TTL_MS) return c;
    const { records, complete } = await listAll(HISTORICAL_TABLE, historicalFormula(fragment), Object.values(HIST), { maxPages: 20 });
    if (!complete) return null;
    const entry = { at: t, count: historicalPresentCount(records, studentId), earliest: historicalEarliestDate(records, studentId) };
    if (historyCache.size > 500) historyCache.clear();
    historyCache.set(studentId, entry);
    return entry;
  }

  return {
    fields: FIELDS,
    /** v1.7.4: Classes.Class / simple_name / day_of_week / active_or_inactive by class ID (cached 10 min). */
    async classInfo(ids) {
      const t = nowMs();
      const out = new Map();
      const miss = [];
      for (const id of new Set((ids || []).filter(isRecId))) {
        const c = classCache.get(id);
        if (c && t - c.at < TTL_MS) out.set(id, c.info);
        else miss.push(id);
      }
      if (miss.length) {
        for (const rec of await readByIds(CLASSES_TABLE, miss, Object.values(CLS))) {
          const info = classInfoOf(rec);
          classCache.set(rec.id, { at: t, info });
          out.set(rec.id, info);
        }
      }
      return out;
    },
    /** §53: the existing age-group label includes the scheduled program length. No field/schema writes. */
    async clockClassInfo(ids) {
      const out = new Map();
      const ageGroup = 'fldDemohczYSaQooD'; // Classes.age_group
      for (const rec of await readByIds(CLASSES_TABLE, [...new Set((ids || []).filter(isRecId))], [...Object.values(CLS), ageGroup])) {
        const info = classInfoOf(rec);
        const value = rec.fields?.[ageGroup];
        const label = Array.isArray(value) ? value.join(' ') : String(value || '');
        const duration = /(?:^|\D)(\d{2,3})\s*minute/i.exec(label);
        out.set(rec.id, { ...info, durationMinutes: duration ? Number(duration[1]) : null });
      }
      return out;
    },
    /** v1.14.67 (queue E): this base's Action Items list: Open, Waiting on parent and Closed in the last day. Summary fields only. */
    async actionItems(schema = ACTION_ITEMS) {
      if (schema.table !== ACTION_ITEMS.table) throw new UpstreamError(400, 'table_not_allowed', 'Not this base\'s Action Items table.');
      return listAll(schema.table, schema.listFormula, listFieldIds(schema), { maxPages: 5 });
    },
    /** v1.14.67: one Action Item with the detail fields (never a phone field). null = not found. */
    async actionItemRecord(id, schema = ACTION_ITEMS) {
      if (!isRecId(id)) throw new UpstreamError(400, 'bad_request', 'Not a record id.');
      if (schema.table !== ACTION_ITEMS.table) throw new UpstreamError(400, 'table_not_allowed', 'Not this base\'s Action Items table.');
      const { records } = await listAll(schema.table, `RECORD_ID()='${id}'`, detailFieldIds(schema), { maxPages: 1 });
      return records.find((r) => r.id === id) ?? null;
    },
    /** v1.14.67: the one Action Items write path (allowlisted body, TEST only: checked again in request()). */
    async patchActionItem(id, fields, schema = ACTION_ITEMS) {
      if (!isRecId(id)) throw new UpstreamError(400, 'bad_request', 'Not a record id.');
      if (schema.table !== ACTION_ITEMS.table) throw new UpstreamError(400, 'table_not_allowed', 'Not this base\'s Action Items table.');
      return request('PATCH', `/${id}`, { fields, typecast: false }, schema.table);
    },
    /** v1.14.64: Students' names by ID (Action Items show who they are about). */
    async actionItemStudentNames(ids) {
      const out = new Map();
      for (const rec of await readByIds(STUDENTS_TABLE, ids, [SF_NAME_FIELD])) {
        const v = rec.fields?.[SF_NAME_FIELD];
        const name = Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' ? v : '';
        if (name.trim()) out.set(rec.id, name.trim());
      }
      return out;
    },
    /** v1.7.4: Students.presents_last_60_days_for_any_class for the roster's students (one read per 25). */
    async studentCounts(ids) {
      const out = new Map();
      for (const rec of await readByIds(STUDENTS_TABLE, ids, [STU.presents60Any])) {
        const v = rec.fields?.[STU.presents60Any];
        const n = typeof v === 'number' ? v : Array.isArray(v) && typeof v[0] === 'number' ? v[0] : null;
        if (n !== null && Number.isFinite(n)) out.set(rec.id, n);
      }
      return out;
    },
    /** v1.9.0: 60-day count + tenure start date for the roster's students (one read per 25; same read as studentCounts). */
    async studentFacts(ids) {
      const out = new Map();
      for (const rec of await readByIds(STUDENTS_TABLE, ids, [...ROSTER_STUDENT_FIELDS])) out.set(rec.id, studentFactsOf(rec));
      return out;
    },
    /** Contractor app part 4 (MIMA_CONTRACTOR_APP, READ only): safe display fields for staff Students records (photo, name, rank, tenure). */
    async staffProfiles(ids) {
      const recs = await readByIds(STUDENTS_TABLE, ids, Object.values(STAFF_PROFILE_FIELDS));
      return recs.map((rec) => staffProfileOf(rec, STAFF_PROFILE_FIELDS));
    },
    /**
     * v1.10.9: the student's earliest present-like Historical date for the roster chip. ONE small request
     * (sorted by date, first 10 rows, ID checked), cached 6 hours per student; reuses historicalCount's cache.
     * null = none found. Throws if Airtable fails (the caller falls back to enrollment dates).
     */
    async historicalStart(studentId, fragment) {
      if (!isRecId(studentId) || !fragment) return null;
      const t = nowMs();
      const full = historyCache.get(studentId);
      if (full && t - full.at < TTL_MS) return full.earliest;
      const c = startCache.get(studentId);
      if (c && t - c.at < 6 * 60 * 60_000) return c.date;
      const qs = new URLSearchParams({ filterByFormula: historicalFormula(fragment), pageSize: '10', returnFieldsByFieldId: 'true' });
      for (const f of Object.values(HIST)) qs.append('fields[]', f);
      qs.set('sort[0][field]', HIST.date);
      qs.set('sort[0][direction]', 'asc');
      const page = await request('GET', `?${qs}`, undefined, HISTORICAL_TABLE);
      const date = historicalEarliestDate(page.records || [], studentId);
      if (startCache.size > 2000) startCache.clear();
      startCache.set(studentId, { at: t, date });
      return date;
    },
    /** v1.7.4: one Current_Attendances row with ONLY the roster fields (fields[] by ID; never attendance_code). */
    async attendanceRow(id) {
      if (!isRecId(id)) throw new UpstreamError(400, 'bad_request', 'Not an attendance record id.');
      const recs = await readByIds(cfg.table, [id], Object.values(FIELDS));
      const rec = recs.find((r) => r.id === id);
      if (!rec) throw new UpstreamError(404, 'not_found', 'No such attendance record.');
      return rec;
    },
    /** v1.7.4: one Students record with the given fields (Students' View / Coach view). */
    async studentRecord(id, fieldIds) {
      if (!isRecId(id)) return null;
      const recs = await readByIds(STUDENTS_TABLE, [id], fieldIds);
      return recs.find((r) => r.id === id) ?? null;
    },
    // P2 adapter: only IDs, statuses and dates. No contacts or arbitrary notes in the audit log.
    async listEnrollments() {
      return listAll(ENROLLMENTS_TABLE, '', Object.values(ENROLL_FIELDS), { maxPages: 100 });
    },
    async getEnrollment(id) {
      if (!isRecId(id)) return null;
      return (await readByIds(ENROLLMENTS_TABLE, [id], Object.values(ENROLL_FIELDS)))[0] ?? null;
    },
    async classRecord(id) {
      if (!isRecId(id)) return null;
      const rec = (await readByIds(CLASSES_TABLE, [id], [...Object.values(CLS), 'fldDemoeAtpWskDkc']))[0];
      return rec ? { id: rec.id, day: classInfoOf(rec).day, capacity: rec.fields?.fldDemoeAtpWskDkc ?? null } : null;
    },
    async studentExists(id) {
      return isRecId(id) && (await readByIds(STUDENTS_TABLE, [id], [STU.name])).some((r) => r.id === id);
    },
    async createEnrollment(fields) {
      const body = { fields, typecast: false, returnFieldsByFieldId: true };
      if (!enrollmentWriteScope(cfg) || !isEnrollmentWriteBody(body, { create: true })) throw new UpstreamError(403, 'enroll_writes_off', 'Enrollment write refused.');
      return request('POST', '', body, ENROLLMENTS_TABLE);
    },
    async patchEnrollment(id, fields, { restore = false } = {}) {
      const body = { fields, typecast: false, returnFieldsByFieldId: true };
      if (!isRecId(id) || !enrollmentWriteScope(cfg) || !isEnrollmentWriteBody(body, { restore })) throw new UpstreamError(403, 'enroll_writes_off', 'Enrollment write refused.');
      return request('PATCH', `/${id}`, body, ENROLLMENTS_TABLE, restore);
    },
    /** v1.7.4: Enrollments by ID (class_linked, status, first/last day, 60-day presents). */
    async enrollmentRecords(ids) {
      return readByIds(ENROLLMENTS_TABLE, ids, Object.values(ENR));
    },
    /** Nov 27 (MIMA_PAUSED_CHIP, READ only): Enrollments pause fields by ID (class_linked, status, pauseStart, pauseEnd). */
    async enrollmentPauseRecords(ids) {
      return readByIds(ENROLLMENTS_TABLE, ids, PAUSE_ENROLL_FIELDS);
    },
    /** Nov 27 (MIMA_PARENT_ENROLL_SEARCH, READ only): Enrollments with status "Parent Enrollment" (cached 60s). */
    async parentEnrollmentRecords() {
      const hit = parentEnrollCache.get('all');
      if (hit && nowMs() - hit.at < 60_000) return hit.value;
      const value = await listAll(ENROLLMENTS_TABLE, '{status}="Parent Enrollment"', PARENT_ENROLL_FIELDS, { maxPages: 10 });
      parentEnrollCache.set('all', { at: nowMs(), value });
      return value;
    },
    ...(allowAdminReads ? {
      // Admin queries reuse the existing GET allowlist, pagination, and rate limiter.
      adminRead: { listAll, readByIds },
    } : {}),
    /** v1.14.5 (rolling attendance, READ only): the Enrollments in the generator's own view (GEN_ENR fields only). */
    async generatorEnrollments() {
      return listAll(ENROLLMENTS_TABLE, '', Object.values(GEN_ENR), { maxPages: 20, view: GENERATOR_VIEW });
    },
    /** v1.14.5 (READ only): every Current_Attendances row dated from..to (inclusive), the given fields (never attendance_code). */
    async rowsBetween(from, to, fieldIds) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return { records: [], complete: false };
      const ids = fieldIds.filter((f) => f !== 'fldDemoDlyHcBZZkA');
      // v1.14.18: tagged rows count as non-existent for GENERATE (it may make a fresh row for that slot); listAll drops them.
      return listAll(cfg.table, `AND(IS_AFTER({attendance_date}, '${addDayIso(from, -1)}'), IS_BEFORE({attendance_date}, '${addDayIso(to, 1)}'))`, ids, { maxPages: 30 });
    },
    /**
     * v1.14.5 (rolling attendance, Gabe 20 Nov 2026: "generation/creation is fine"): CREATE Current_Attendances rows, 10 per
     * request, typecast off, only the generator's allowlisted fields (never attendance_code). No PATCH, no DELETE here.
     */
    async createAttendanceRows(list) {
      const allowed = new Set(Object.values(GEN_CA));
      for (const fields of list) for (const k of Object.keys(fields)) if (!allowed.has(k) || k === 'fldDemoDlyHcBZZkA') throw new UpstreamError(400, 'field_not_allowed', k);
      const out = [];
      for (const part of chunk(list, 10)) {
        const r = await request('POST', '', { records: part.map((fields) => ({ fields })), typecast: false, returnFieldsByFieldId: true });
        out.push(...(r.records || []));
      }
      return out;
    },
    /** v1.7.4: the student's Current_Attendances rows (name filter; the caller keeps only rows with the exact student ID). */
    async studentRows(fragment) {
      const fieldIds = STUDENT_ROW_FIELDS.map((k) => FIELDS[k]);
      return listAll(cfg.table, studentRowsFormula(fragment), fieldIds, { maxPages: 10 });
    },
    /**
     * v1.14.4 (gap audit, t319u attendance history): EVERY Current_Attendances row of the student (no 61-day window), READ only.
     * Only asked for when a coach taps "Show older classes" in Attendance history. Name filter; the caller keeps the exact id.
     */
    async studentRowsAll(fragment) {
      if (!fragment) return { records: [], complete: false };
      const fieldIds = STUDENT_ROW_FIELDS.map((k) => FIELDS[k]);
      return listAll(cfg.table, `FIND("${fragment}", ARRAYJOIN({student_linked}))`, fieldIds, { maxPages: 20 });
    },
    /**
     * v1.14: the student's Current_Attendances rows from `from` to `to` (inclusive; YYYY-MM-DD), READ only:
     * their next scheduled classes and any make-up already booked. Name filter; the caller keeps the exact student id.
     */
    async upcomingStudentRows(fragment, from, to) {
      if (!fragment || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return { records: [], complete: false };
      const fieldIds = STUDENT_ROW_FIELDS.map((k) => FIELDS[k]);
      const formula = `AND(FIND("${fragment}", ARRAYJOIN({student_linked})), IS_AFTER({attendance_date}, '${addDayIso(from, -1)}'), IS_BEFORE({attendance_date}, '${addDayIso(to, 1)}'))`;
      return listAll(cfg.table, formula, fieldIds, { maxPages: 2 });
    },
    /**
     * v1.7.7: the 60-day Current_Attendances rows for a class's students (20 name fragments per read).
     * Callers keep only rows whose student_linked has the exact ID. complete=false if any read stopped early.
     */
    async rosterWindowRows(fragments) {
      const fieldIds = STUDENT_ROW_FIELDS.map((k) => FIELDS[k]);
      const records = [];
      let complete = true;
      for (const part of chunk([...new Set(fragments)], 20)) {
        const formula = rosterRatesFormula(part);
        if (!formula) continue;
        const out = await listAll(cfg.table, formula, fieldIds, { maxPages: 20 });
        records.push(...out.records);
        if (!out.complete) complete = false;
      }
      return { records, complete };
    },
    /**
     * v1.7.4: how many present-like Historical_Attendances rows this student has (name filter first,
     * then only rows linked to this exact student ID). Cached 10 minutes per student. null when the
     * read did not finish (never a partial number).
     */
    async historicalCount(studentId, fragment) {
      const h = await loadHistory(studentId, fragment);
      return h ? h.count : null;
    },
    /**
     * v1.10.8: the EARLIEST present-like Historical_Attendances date for this student (YYYY-MM-DD), from the
     * same cached read as historicalCount (no extra request). null = none found or the read did not finish.
     */
    async historicalEarliest(studentId, fragment) {
      const h = await loadHistory(studentId, fragment);
      return h ? h.earliest : null;
    },
    /** Every Current_Attendances record for one date (follows pagination; each page is rate-limited). */
    async listByDate(date, { includePauseEnd = false } = {}) {
      const out = [];
      let offset;
      do {
        const qs = new URLSearchParams({ filterByFormula: dateFormula(date, cfg.dateFieldName), pageSize: '100', returnFieldsByFieldId: 'true' });
        for (const f of Object.values(FIELDS)) qs.append('fields[]', f);
        if (TAG) qs.append('fields[]', TAG);
        if (includePauseEnd) qs.append('fields[]', PAUSE_END_DATE_FIELD);
        if (offset) qs.set('offset', offset);
        const page = await request('GET', `?${qs}`);
        // v1.14.18: a row CLEANUP tagged for deletion does not exist for the iPad.
        out.push(...(page.records || []).filter((r) => !isTaggedRow(r, TAG)));
        offset = page.offset;
      } while (offset);
      return out;
    },
    /** Writes ONLY present_yes_no / absent_yes_no on one record. */
    async patchAttendance(id, patch) {
      if (!/^rec[A-Za-z0-9]{14}$/.test(String(id))) throw new UpstreamError(400, 'bad_request', 'Not an attendance record id.');
      const fields = patchToFields(patch, FIELDS);
      for (const k of Object.keys(fields)) if (!WRITE.includes(k)) throw new UpstreamError(400, 'field_not_allowed', k);
      return request('PATCH', `/${id}`, { fields, typecast: false, returnFieldsByFieldId: true });
    },
    /** v1.6.0: coach "Hide from roster". Writes ONLY attendance_detail = HIDE_DETAIL on one record. */
    /** v1.14.60: one "Hidden by Coach" row -> Make Up + Present (the caller checked it is hidden). Two fields, typecast off. */
    async unhideAsMakeup(id) {
      if (!/^rec[A-Za-z0-9]{14}$/.test(String(id))) throw new UpstreamError(400, 'bad_request', 'Not an attendance record id.');
      // v1.14.68 (Gemini LIVE review MED-1): Present also clears Absent in the same PATCH (never both ticked)
      return request('PATCH', `/${id}`, { fields: { [DETAIL_FIELD]: WALKIN_DETAIL, [F.present]: true, [FIELDS.absent]: false }, typecast: false, returnFieldsByFieldId: true });
    },
    async hideAttendance(id) {
      if (!/^rec[A-Za-z0-9]{14}$/.test(String(id))) throw new UpstreamError(400, 'bad_request', 'Not an attendance record id.');
      const fields = hideToFields({ attendanceDetail: HIDE_DETAIL });
      if (Object.keys(fields).length !== 1 || fields[DETAIL_FIELD] !== HIDE_DETAIL) throw new UpstreamError(400, 'field_not_allowed', 'hide');
      // v1.6.2: "Hidden by Coach" is added to the base by hand, so no typecast (a renamed option
      // fails loudly instead of Airtable quietly creating a duplicate).
      return request('PATCH', `/${id}`, { fields, typecast: false, returnFieldsByFieldId: true });
    },
    /**
     * t292 (Gabe t292u): Coach-mode type pills. Writes ONLY attendance_detail on one record, to one allowlisted option
     * (server/detailEdit.mjs), typecast off (a renamed option fails loudly instead of Airtable creating a new one).
     */
    async setAttendanceDetail(id, detail) {
      if (!isRecId(id)) throw new UpstreamError(400, 'bad_request', 'Not an attendance record id.');
      const fields = detailToFields({ detail });
      if (Object.keys(fields).length !== 1 || fields[DETAIL_FIELD] !== detail) throw new UpstreamError(400, 'field_not_allowed', 'detail');
      return request('PATCH', `/${id}`, { fields, typecast: false, returnFieldsByFieldId: true });
    },
    /** v1.7.2: picker search on Students (read only). Max 25 per formula; the server calls starts-with and contains separately. */
    async searchStudents(formula) {
      const qs = new URLSearchParams({ filterByFormula: formula, pageSize: '25', maxRecords: '25', returnFieldsByFieldId: 'true' });
      qs.append('sort[0][field]', 'student');
      for (const f of [...Object.values(SF), ...PICK_START_FIELDS, PICK_RANK_FIELD]) qs.append('fields[]', f); // v1.14.135: + start dates (Member since); v1.14.137: + the roster's rank
      const page = await request('GET', `?${qs}`, undefined, STUDENTS_TABLE);
      return page.records || [];
    },
    /** Nov 27 (MIMA_PARENT_ENROLL_SEARCH, READ only): Students by ID with picker fields only. */
    async studentsByIdsForPick(ids) {
      return readByIds(STUDENTS_TABLE, ids, [...Object.values(SF), ...PICK_START_FIELDS, PICK_RANK_FIELD]);
    },
    /**
     * v1.8.2: append one photo to Students.main_photo through Airtable's content API
     * (POST content.airtable.com/v0/{base}/{record}/{field}/uploadAttachment). The ONLY photo write: that one field,
     * append only (no PATCH of the array, no delete). Returns the newest attachment as { id, url, filename }.
     */
    async uploadMainPhoto(studentId, fileBase64, contentType, filename) {
      if (contentType !== 'image/jpeg' && contentType !== 'image/png') throw new UpstreamError(400, 'bad_request', 'Photos must be JPEG or PNG.');
      return uploadAttachmentTo(studentId, PHOTO_FIELD, fileBase64, contentType, filename);
    },
    /**
     * t269u: APPEND one attachment to Students.old_photos (the current photo, before it is replaced). Same content-API
     * append as main_photo: never a PATCH of the array, never a delete.
     */
    async appendOldPhoto(studentId, fileBase64, contentType, filename) {
      if (!/^image\/[a-z0-9.+-]+$/.test(String(contentType))) throw new UpstreamError(400, 'bad_request', 'Old photos must be images.');
      return uploadAttachmentTo(studentId, OLD_PHOTOS_FIELD, fileBase64, contentType, filename);
    },
    /** t269u: the student's main_photo attachments (read only). */
    async studentPhotos(studentId) {
      if (!isRecId(studentId)) return [];
      const recs = await readByIds(STUDENTS_TABLE, [studentId], [PHOTO_FIELD]);
      const rec = recs.find((r) => r.id === studentId);
      const raw = rec?.fields?.[PHOTO_FIELD];
      return Array.isArray(raw) ? raw.filter((a) => a && a.url) : [];
    },
    /**
     * t269u: download one attachment Airtable sent us (only its own attachment hosts over https; data: URLs only in the
     * local harness). Falls back to Airtable's "full" thumbnail when the original is over the 5 MB upload limit (the
     * original itself stays in main_photo, which is append-only).
     */
    async downloadAttachment(att, { maxBytes = ATTACHMENT_UPLOAD_MAX } = {}) {
      const okUrl = (u) => {
        try {
          const x = new URL(String(u));
          if (x.protocol === 'https:' && /^(v\d+\.airtableusercontent\.com|dl\.airtable\.com)$/.test(x.hostname)) return true;
          return cfg.allowHttp === true && x.protocol === 'data:';
        } catch {
          return false;
        }
      };
      const tries = [];
      if (Number(att?.size) > 0 && Number(att.size) <= maxBytes) tries.push(att.url);
      if (att?.thumbnails?.full?.url) tries.push(att.thumbnails.full.url);
      if (!tries.length && att?.url) tries.push(att.url);
      for (const u of tries) {
        if (!okUrl(u)) continue;
        let res;
        try {
          res = await fetchImpl(u, { method: 'GET' });
        } catch {
          continue;
        }
        if (!res.ok) continue;
        if (res.url && !okUrl(res.url)) continue; // followed a redirect off Airtable's hosts
        const buf = new Uint8Array(await res.arrayBuffer());
        if (!buf.length || buf.length > maxBytes) continue;
        const type = String(res.headers.get('content-type') || att.type || 'image/jpeg').split(';')[0].trim().toLowerCase();
        return { bytes: buf, type: /^image\//.test(type) ? type : 'image/jpeg' };
      }
      throw new UpstreamError(502, 'photo_download_failed', 'Could not read the current photo from Airtable.');
    },
    /** v1.7.0: true only if the ID is a record in that table (Students or Classes). */
    async recordExists(table, id) {
      if (!isRecId(id)) return false;
      // RECORD_ID() filter on the table itself (a GET by ID alone is not proof of the table).
      const qs = new URLSearchParams({ filterByFormula: `RECORD_ID()='${id}'`, pageSize: '1', maxRecords: '1', returnFieldsByFieldId: 'true' });
      if (table === STUDENTS_TABLE) qs.append('fields[]', SF.name);
      const page = await request('GET', `?${qs}`, undefined, table);
      return (page.records || []).some((r) => r.id === id);
    },
    /** v1.7.0: Change student. Writes ONLY student_linked on one record. */
    async setStudent(id, studentId) {
      if (!isRecId(id)) throw new UpstreamError(400, 'bad_request', 'Not an attendance record id.');
      const fields = studentToFields({ studentId });
      if (Object.keys(fields).length !== 1 || !(WALKIN.student in fields)) throw new UpstreamError(400, 'field_not_allowed', 'student');
      return request('PATCH', `/${id}`, { fields, typecast: false, returnFieldsByFieldId: true });
    },
    /** v1.11.3: Guardians search for "New student from this booking" (READ only; name, phone, email). */
    async searchGuardians(formula) {
      const qs = new URLSearchParams({ filterByFormula: formula, pageSize: '10', maxRecords: '10', returnFieldsByFieldId: 'true' });
      for (const f of [NEW_GUARDIAN.first, NEW_GUARDIAN.last, NEW_GUARDIAN.phone, GUARDIAN_EMAIL_FIELD]) qs.append('fields[]', f);
      const page = await request('GET', `?${qs}`, undefined, GUARDIANS_TABLE);
      return page.records || [];
    },
    /**
     * t282u: every active-ish student for the placeholder "Find the booked student" ranking (READ only; name, first,
     * last, rank, class lookup, type, enrolled?, guardian links). Cached 3 minutes in this function instance.
     */
    async listStudentsForMatch() {
      const hit = matchCache.get('all');
      if (hit && nowMs() - hit.at < 3 * 60_000) return hit.records;
      const active = [ENROLLED_FORMULA, ...ACTIVE_TYPES.map((t) => `FIND("${t}", {${SF_NAMES.type}}&"")`)];
      const { records } = await listAll(STUDENTS_TABLE, `OR(${active.join(', ')})`, [SF.name, SF.first, SF.last, SF.rank, SF.classes, SF.type, SF.enrolled, ...GUARDIAN_LINKS], { maxPages: 15 });
      matchCache.set('all', { at: nowMs(), records });
      return records;
    },
    /** t282u: the same fields for a few students by ID (contact-matched students who aren't active). READ only. */
    async studentsForMatchByIds(ids) {
      return readByIds(STUDENTS_TABLE, ids, [SF.name, SF.first, SF.last, SF.rank, SF.classes, SF.type, SF.enrolled, ...GUARDIAN_LINKS]);
    },
    /** t282u: guardians whose phone or email is on the booking, with their linked students. READ only. */
    async guardiansByContact(formula) {
      const qs = new URLSearchParams({ filterByFormula: formula, pageSize: '20', maxRecords: '20', returnFieldsByFieldId: 'true' });
      for (const f of [NEW_GUARDIAN.first, NEW_GUARDIAN.phone, GUARDIAN_EMAIL_FIELD, NEW_GUARDIAN.students]) qs.append('fields[]', f);
      const page = await request('GET', `?${qs}`, undefined, GUARDIANS_TABLE);
      return page.records || [];
    },
    /** t282u: guardian first names by ID (READ only; first name only). */
    async guardianFirstNames(ids) {
      const recs = await readByIds(GUARDIANS_TABLE, ids, [NEW_GUARDIAN.first]);
      return new Map(recs.map((r) => [r.id, String(r.fields?.[NEW_GUARDIAN.first] ?? '').trim()]));
    },
    /**
     * v1.11.3: ONE Students create for a placeholder-linked booking row (first_name, last_name, notes, guardian_1 only),
     * then ONE relink (student_linked on that row, via setStudent). Never attendance_code / present_yes_no / an Enrollment.
     * If the relink fails the new student stays (flagged for admin review) and the error carries its ID.
     */
    async createStudentForBooking(parts) {
      const ok = new Set([...Object.values(NEW_STUDENT), GUARDIAN_1]);
      for (const k of Object.keys(parts.student)) if (!ok.has(k) || k === 'fldDemoDlyHcBZZkA') throw new UpstreamError(400, 'field_not_allowed', k);
      const stu = await request('POST', '', { fields: parts.student, typecast: false, returnFieldsByFieldId: true }, STUDENTS_TABLE);
      try {
        const rec = await this.setStudent(parts.rowId, stu.id);
        return { studentId: stu.id, row: rec };
      } catch (e) {
        throw Object.assign(new UpstreamError(502, 'relink_failed', 'The student was created but the row was not relinked.'), { studentId: stu.id, cause: e });
      }
    },
    /** v1.7.0: Add walk-in. Creates ONE Current_Attendances row with the walk-in fields only. */
    async createWalkIn(body, todayHst) {
      const fields = walkInToFields(body, todayHst);
      const allowed = new Set([...Object.values(WALKIN), ADMIN_REVIEW.field]);
      for (const k of Object.keys(fields)) if (!allowed.has(k) || k === 'fldDemoDlyHcBZZkA') throw new UpstreamError(400, 'field_not_allowed', k);
      return request('POST', '', { fields, typecast: false, returnFieldsByFieldId: true });
    },
    /**
     * v1.8.0: a student's guardian_1..3 (Students links) -> [{ name, phone }] from the Guardians table. Read only.
     * v1.8.1: also the student's pronoun from Students.gender (He / She / They, else null: never guessed).
     */
    async guardiansOfStudent(studentId) {
      const st = await request('GET', `/${studentId}?${new URLSearchParams([['returnFieldsByFieldId', 'true']])}`, undefined, STUDENTS_TABLE).catch(() => null);
      const ids = [];
      // v1.14: Students.guardian_1 is the PRIMARY guardian (the slot each id came from is kept).
      const primaryIds = new Set();
      GUARDIAN_LINKS.forEach((f, slot) => {
        const v = st?.fields?.[f];
        for (const x of Array.isArray(v) ? v : []) {
          if (typeof x !== 'string' || !/^rec[A-Za-z0-9]{14}$/.test(x)) continue;
          if (slot === 0) primaryIds.add(x);
          if (!ids.includes(x)) ids.push(x);
        }
      });
      const out = [];
      for (const id of ids.slice(0, 3)) {
        const g = await request('GET', `/${id}?${new URLSearchParams([['returnFieldsByFieldId', 'true']])}`, undefined, GUARDIANS_TABLE).catch(() => null);
        if (!g) continue;
        const name = [g.fields?.[NEW_GUARDIAN.first], g.fields?.[NEW_GUARDIAN.last]].filter((x) => typeof x === 'string' && x.trim()).join(' ').trim();
        const phone = typeof g.fields?.[NEW_GUARDIAN.phone] === 'string' ? g.fields[NEW_GUARDIAN.phone] : null;
        out.push({ name: name || 'Guardian', phone, primary: primaryIds.has(id) });
      }
      const sn = st?.fields?.[SF.name];
      return { guardians: out, pronoun: pronounOf(st?.fields?.[STUDENT_GENDER]), studentName: typeof sn === 'string' ? sn : null };
    },
    /**
     * Send's allowlist check, by SLOT, the way the LIVE Send automation picks guardians.
     * slots = [1] (Students.guardian_1), [2] (guardian_2) or [1, 2]. Returns { slot, id, phone } for EVERY record linked in those
     * slots: no cap of 3, no merging of the same person across slots. FAIL-CLOSED (unlike guardiansOfStudent, which stays lenient
     * for its other callers): throws if the student or ANY picked guardian can't be read, a link isn't a record id, or a slot holds
     * more than 10 records. Read only.
     */
    async guardianSlotsForSend(studentId, slots) {
      const refuse = () => new UpstreamError(502, 'guardians_unreadable', 'Guardians could not be read.');
      if (!isRecId(studentId)) throw refuse();
      const q = `?${new URLSearchParams([['returnFieldsByFieldId', 'true']])}`;
      const st = await request('GET', `/${studentId}${q}`, undefined, STUDENTS_TABLE);
      if (!st || st.id !== studentId || !st.fields || typeof st.fields !== 'object') throw refuse();
      const out = [];
      for (const slot of slots) {
        if (slot !== 1 && slot !== 2) throw refuse();
        const v = st.fields[GUARDIAN_LINKS[slot - 1]];
        const ids = v === undefined || v === null ? [] : Array.isArray(v) ? v : null;
        if (!ids || ids.length > 10) throw refuse();
        for (const id of ids) {
          if (!isRecId(id)) throw refuse();
          const g = await request('GET', `/${id}${q}`, undefined, GUARDIANS_TABLE);
          if (!g || g.id !== id || !g.fields || typeof g.fields !== 'object') throw refuse();
          const phone = typeof g.fields[NEW_GUARDIAN.phone] === 'string' ? g.fields[NEW_GUARDIAN.phone] : null;
          out.push({ slot, id, phone });
        }
      }
      return out;
    },
    /**
     * v1.14.52 (CALAHR round 4, item 1): guardians for up to 25 students in 2-3 Airtable reads (one Students batch, one
     * Guardians batch) instead of 1 + 3 reads per student. Opening Check-ins used to fire ~15 lookups at once. Read only.
     * Returns { [studentId]: { guardians, pronoun } }.
     */
    async guardiansOfStudents(studentIds) {
      const sids = [...new Set((studentIds || []).filter(isRecId))].slice(0, 25);
      const out = {};
      if (!sids.length) return out;
      const studs = await readByIds(STUDENTS_TABLE, sids, [...GUARDIAN_LINKS, SF.name, STUDENT_GENDER]);
      const per = new Map();
      const all = [];
      for (const st of studs) {
        const ids = [];
        const primaryIds = new Set();
        GUARDIAN_LINKS.forEach((f, slot) => {
          const v = st?.fields?.[f];
          for (const x of Array.isArray(v) ? v : []) {
            if (typeof x !== 'string' || !/^rec[A-Za-z0-9]{14}$/.test(x)) continue;
            if (slot === 0) primaryIds.add(x);
            if (!ids.includes(x)) ids.push(x);
          }
        });
        per.set(st.id, { ids: ids.slice(0, 3), primaryIds, pronoun: pronounOf(st?.fields?.[STUDENT_GENDER]) });
        for (const id of ids.slice(0, 3)) if (!all.includes(id)) all.push(id);
      }
      const gs = new Map();
      if (all.length) for (const g of await readByIds(GUARDIANS_TABLE, all, [NEW_GUARDIAN.first, NEW_GUARDIAN.last, NEW_GUARDIAN.phone])) gs.set(g.id, g);
      for (const sid of sids) {
        const p = per.get(sid);
        const guardians = [];
        for (const id of p?.ids || []) {
          const g = gs.get(id);
          if (!g) continue;
          const name = [g.fields?.[NEW_GUARDIAN.first], g.fields?.[NEW_GUARDIAN.last]].filter((x) => typeof x === 'string' && x.trim()).join(' ').trim();
          const phone = typeof g.fields?.[NEW_GUARDIAN.phone] === 'string' ? g.fields[NEW_GUARDIAN.phone] : null;
          guardians.push({ name: name || 'Guardian', phone, primary: p.primaryIds.has(id) });
        }
        out[sid] = { guardians, pronoun: p?.pronoun ?? null };
      }
      return out;
    },
    /**
     * v1.7.8: brand-new student from Add student. Three creates with exact allowlists (never attendance_code,
     * never enrollment_linked, never an Enrollment). Returns { studentId, guardianId, row, warnings }.
     * If a later step fails, the earlier records stay (they are flagged for admin review) and the error says so.
     */
    async createNewStudent(parts) {
      const only = (fields, allowedObj) => {
        const ok = new Set(Object.values(allowedObj));
        for (const k of Object.keys(fields)) if (!ok.has(k) || k === 'fldDemoDlyHcBZZkA') throw new UpstreamError(400, 'field_not_allowed', k);
        return fields;
      };
      const stu = await request('POST', '', { fields: only(parts.student, NEW_STUDENT), typecast: false, returnFieldsByFieldId: true }, STUDENTS_TABLE);
      const warnings = [];
      let guardianId = null;
      try {
        const g = await request('POST', '', { fields: only({ ...parts.guardian, [NEW_GUARDIAN.students]: [stu.id] }, NEW_GUARDIAN), typecast: false, returnFieldsByFieldId: true }, GUARDIANS_TABLE);
        guardianId = g.id;
      } catch {
        warnings.push('guardian_not_saved');
      }
      let row;
      try {
        row = await request('POST', '', { fields: only(parts.row(stu.id), { ...WALKIN, review: ADMIN_REVIEW.field }), typecast: false, returnFieldsByFieldId: true });
      } catch (e) {
        throw Object.assign(new UpstreamError(502, 'row_not_saved', 'The student was created but the attendance row was not.'), { studentId: stu.id, cause: e });
      }
      return { studentId: stu.id, guardianId, row, warnings };
    },
    /** v1.14.71 contact share (READ only): currently enrolled students (enrolled? = "yes"), name fields only. Up to 600. */
    async contactShareStudents({ studentsTable, fields }) {
      return listAll(studentsTable, ENROLLED_FORMULA, fields, { maxPages: 6 });
    },
    /**
     * v1.14.71 contact share (READ only): a student's guardians (guardian_1..3 links, first link per slot) with name, phone, email
     * and, when configured, an opt-out checkbox. [{ id, slot: 'guardian-N', name, phone, email, optedOut }].
     */
    async contactShareGuardians(studentId, { guardianLinks, guardiansTable, studentsTable, fields }) {
      if (!isRecId(studentId)) return [];
      const [st] = await readByIds(studentsTable, [studentId], [...guardianLinks]);
      if (!st) return [];
      const slots = [];
      guardianLinks.forEach((f, i) => {
        const v = st.fields?.[f];
        const id = (Array.isArray(v) ? v : []).find((x) => isRecId(x));
        if (id && !slots.some((x) => x.id === id)) slots.push({ id, slot: `guardian-${i + 1}` });
      });
      if (!slots.length) return [];
      const want = [fields.first, fields.last, fields.phone, fields.email, ...(fields.optOut ? [fields.optOut] : [])];
      const recs = new Map((await readByIds(guardiansTable, slots.map((x) => x.id), want)).map((g) => [g.id, g]));
      const str = (v) => (typeof v === 'string' ? v.trim() : '');
      return slots.filter((x) => recs.has(x.id)).map((x) => {
        const f = recs.get(x.id).fields || {};
        return { id: x.id, slot: x.slot, name: [str(f[fields.first]), str(f[fields.last])].filter(Boolean).join(' '), phone: str(f[fields.phone]) || null,
          email: str(f[fields.email]) || null, optedOut: fields.optOut ? f[fields.optOut] === true : false };
      });
    },
    /** Read one record back (TEST pass): field IDs, both checkboxes. */
    /** v1.9.0: Office lists (READ only). Up to 600 students / 200 notes; `complete` false if cut short.
     *  Gabe 23 Nov 2026: was 300 (3 pages); 306 people qualified on 23 Nov, so the newest leads could be cut off. */
    async officeStudents() {
      return listAll(STUDENTS_TABLE, OFFICE_FORMULA, Object.values(OFFICE_STU), { maxPages: 6 });
    },
    /** v1.9.1: retention reads (READ only). Active students (<= 500), current enrollments (<= 600). */
    async retentionStudents() {
      return listAll(STUDENTS_TABLE, RET_STUDENTS_FORMULA, Object.values(RET_STU), { maxPages: 5 });
    },
    /** v1.9.4: Office > Memberships (READ only). All memberships (<= 500), billable enrollments (<= 800), names by ID. */
    async membershipRecords() {
      return listAll(BILLING_MEMBERSHIPS_TABLE, BM_FORMULA, Object.values(BM), { maxPages: 5 });
    },
    async billableEnrollments() {
      return listAll(ENROLLMENTS_TABLE, BM_ENR_FORMULA, Object.values(BM_ENR), { maxPages: 8 });
    },
    async studentNames(ids) {
      return readByIds(STUDENTS_TABLE, ids, Object.values(BM_STU));
    },
    async guardianNames(ids) {
      return readByIds(GUARDIANS_TABLE, ids, Object.values(BM_GUA));
    },
    async retentionEnrollments() {
      return listAll(ENROLLMENTS_TABLE, RET_ENROLLMENTS_FORMULA, Object.values(RET_ENR), { maxPages: 6 });
    },
    /** One 30-day window of Current_Attendances (STUDENT_ROW_FIELDS only; never attendance_code), <= 1500 rows. */
    async retentionWindowRows(formula) {
      const fieldIds = STUDENT_ROW_FIELDS.map((k) => FIELDS[k]);
      return listAll(cfg.table, formula, fieldIds, { maxPages: 15 });
    },
    /** v1.9.6: Office › Added by hand (READ only). Rows with no enrollment_linked, last ~15 days, <= 1000. */
    async walkInRows() {
      return listAll(cfg.table, walkInsFormula(), walkInRowFields(FIELDS), { maxPages: 10 });
    },
    /** 90 days of rows for these students (20 name fragments per read; the caller keeps exact student IDs). */
    async walkInHistoryRows(fragments) {
      const records = [];
      let complete = true;
      for (const part of chunk([...new Set(fragments)], 20)) {
        const formula = walkInHistoryFormula(part);
        if (!formula) continue;
        const out = await listAll(cfg.table, formula, walkInHistoryFields(FIELDS), { maxPages: 10 });
        records.push(...out.records);
        if (!out.complete) complete = false;
      }
      return { records, complete };
    },
    async walkInStudents(ids) {
      return readByIds(STUDENTS_TABLE, ids, [...WALKIN_STU_FIELDS]);
    },
    async walkInEnrollments(ids) {
      return readByIds(ENROLLMENTS_TABLE, ids, [...WALKIN_ENR_FIELDS]);
    },
    /** v1.9.1 (P2): the five Office fields of one student (for the undo log), and the guarded PATCH. */
    async officeStudentFields(id) {
      if (!isRecId(id)) return null;
      const recs = await readByIds(STUDENTS_TABLE, [id], [...OFFICE_WRITE_FIELD_IDS]);
      return recs.find((r) => r.id === id) ?? null;
    },
    async patchOfficeStudent(id, fields) {
      if (!isRecId(id)) throw new UpstreamError(400, 'bad_request', 'Not a student id.');
      return request('PATCH', `/${id}`, { fields, typecast: false, returnFieldsByFieldId: true }, STUDENTS_TABLE);
    },
    async notesToRenee() {
      return listAll(NOTES_TO_RENEE_TABLE, NTK_FORMULA, Object.values(NTK), { maxPages: 5 }); // v1.14.43: up to 500
    },
    // ---------------- v1.10.0 Promotions ----------------
    /** Enrolled students whose static_is_promotion_due is not empty (read only). */
    async promotionDueStudents() {
      return listAll(STUDENTS_TABLE, PROMO_DUE_FORMULA, PROMO_STU_FIELDS, { maxPages: 4 });
    },
    async promotionStudents(ids) {
      return readByIds(STUDENTS_TABLE, ids, PROMO_STU_FIELDS);
    },
    async rankNames(ids) {
      const recs = await readByIds(RANKS_TABLE, ids, Object.values(RANK));
      return recs;
    },
    /** Today's rows: student link, detail and promoted? only. */
    async promotionRows(date, includeEventLink = false) {
      const fields = includeEventLink ? [...PROMO_ATT_FIELDS, PROMO_S5_FIELD] : PROMO_ATT_FIELDS;
      return listAll(cfg.table, dateFormula(date, cfg.dateFieldName), fields, { maxPages: 5 });
    },
    async promotionRow(id) {
      if (!isRecId(id)) throw new UpstreamError(400, 'bad_request', 'Not an attendance record id.');
      const qs = new URLSearchParams({ returnFieldsByFieldId: 'true' });
      return request('GET', `/${id}?${qs}`);
    },
    /** The ONE promotion write: promoted? = true on one Current_Attendances row (separate write token). */
    async awardPromotion(id) {
      if (!isRecId(id)) throw new UpstreamError(400, 'bad_request', 'Not an attendance record id.');
      return request('PATCH', `/${id}`, promotionAwardBody());
    },
    /** Rank_Promotion_Events created since `iso` (read only; the caller filters by student). */
    async promotionEventsSince(iso) {
      return listAll(PROMOTION_EVENTS_TABLE, eventsSinceFormula(iso), [EVT.student, EVT.event, EVT.date], { maxPages: 2 });
    },
    /** This month's active rank promotion events, for the one-promotion-per-month refusal. */
    async monthPromotionEvents(month) {
      return listAll(PROMOTION_EVENTS_TABLE, monthPromotionEventsFormula(month), [EVT.student, EVT.event, EVT.date], { maxPages: 3 });
    },
    async sotmEvents() {
      return listAll(PROMOTION_EVENTS_TABLE, SOTM_FORMULA, [EVT.student, EVT.event, EVT.date], { maxPages: 3 });
    },
    /** The ONE SOTM write: create one Rank_Promotion_Events row with the three allowlisted fields. */
    async createSotm(studentId, date) {
      return request('POST', '', sotmCreateBody(studentId, date), PROMOTION_EVENTS_TABLE);
    },
    async promotionEventDates(ids) {
      return readByIds(PROMOTION_EVENTS_TABLE, ids, [EVT.date]);
    },
    /** v1.10.6/7: read ONE Rank_Promotion_Events record by field ID (undo_status + notes). */
    async promotionEventRecord(id) {
      if (!/^rec[A-Za-z0-9]{14}$/.test(String(id))) throw new UpstreamError(400, 'bad_request', 'Not an event record id.');
      return request('GET', `/${id}?returnFieldsByFieldId=true`, undefined, PROMOTION_EVENTS_TABLE);
    },
    /** v1.10.7: the ONLY undo write: promoted? = false on one Current_Attendances row (N1a/N1b then do the undo). */
    async undoUntick(id) {
      if (!isRecId(id)) throw new UpstreamError(400, 'bad_request', 'Not an attendance record id.');
      return request('PATCH', `/${id}`, undoUntickBody());
    },
    /** v1.12.x: the notes on one CA row and its student (READ). -> { rowNotes, adminNotes, studentId, studentNotes } */
    async getNotes(rowId) {
      if (!/^rec[A-Za-z0-9]{14}$/.test(String(rowId))) throw new UpstreamError(400, 'bad_request', 'Not an attendance record id.');
      const qs = new URLSearchParams([['returnFieldsByFieldId', 'true']]);
      const row = await request('GET', `/${rowId}?${qs}`);
      const f = row?.fields || {};
      const sl = f[FIELDS.student];
      const studentId = Array.isArray(sl) ? sl.map((x) => (typeof x === 'object' && x ? x.id : x)).find((x) => /^rec[A-Za-z0-9]{14}$/.test(String(x))) || null : null;
      const lookup = f[ADMIN_NOTES_LOOKUP];
      const adminNotes = (Array.isArray(lookup) ? lookup : lookup ? [lookup] : []).filter((x) => typeof x === 'string' && x.trim()).join('\n').trim() || null;
      let studentNotes = null;
      if (studentId) {
        const st = await request('GET', `/${studentId}?${qs}`, undefined, STUDENTS_TABLE).catch(() => null);
        const v = st?.fields?.[NOTE_FIELDS.student];
        studentNotes = typeof v === 'string' ? v : '';
      }
      const rv = f[NOTE_FIELDS.row];
      return { rowNotes: typeof rv === 'string' ? rv : '', adminNotes, studentId, studentNotes };
    },
    /** v1.12.x: write ONE notes field (the caller built the full new value: new entry on top, old text kept). */
    async writeNote(scope, recordId, value) {
      if (!/^rec[A-Za-z0-9]{14}$/.test(String(recordId))) throw new UpstreamError(400, 'bad_request', 'Not a record id.');
      const field = scope === 'student' ? NOTE_FIELDS.student : NOTE_FIELDS.row;
      const table = scope === 'student' ? STUDENTS_TABLE : cfg.table;
      const out = await request('PATCH', `/${recordId}`, { fields: { [field]: value }, typecast: false, returnFieldsByFieldId: true }, table);
      const v = out?.fields?.[field];
      return typeof v === 'string' ? v : '';
    },
    async getRecord(id) {
      if (!/^rec[A-Za-z0-9]{14}$/.test(String(id))) throw new UpstreamError(400, 'bad_request', 'Not an attendance record id.');
      return request('GET', `/${id}?returnFieldsByFieldId=true`);
    },
  };
}
