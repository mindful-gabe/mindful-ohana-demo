// Phase 9: read-only day-by-day attendance for the family and kid screens, behind
// FAMILY_FLAG_ATTENDANCE_HISTORY:
//   * table Current_Attendances (tblDemoBtlcYXsjdg) ONLY; never the historical table tblDemopToUGowiRc
//   * GET only, fields[] by id + returnFieldsByFieldId, filterByFormula on the student link + a 90-day window,
//     10-20 students per request, pageSize 100, about 1 request per second, backoff on 429
//   * 15-minute cache per family + in-flight dedupe; read only when a page opens (no polling)
// attendance_code (fldDemoDlyHcBZZkA) is NEVER requested. The schema check on Nov 18 showed that the field the GO
// listed as "status" (fldDemoDlyHcBZZkA) IS attendance_code, so the status source is a separate, explicit setting
// (FAMILY_ATTENDANCE_STATUS_SOURCE). The source is the two checkboxes
// (present_yes_no + absent_yes_no), now the default; a past row with neither ticked is "unmarked" (grey, never in a
// streak); details are an ALLOWLIST; filterByFormula uses {Field Name} resolved from the schema.

export const DEFAULT_STATUS_SOURCE = 'checkbox';
export const ATT_TABLE = 'tblDemoBtlcYXsjdg';
export const HISTORICAL_TABLE = 'tblDemopToUGowiRc'; // listed only so the guard can refuse it
export const ATT_FIELDS = Object.freeze({
  student: 'fldDemoNGvSZjUkeG', // student_linked
  date: 'fldDemoGnUMhzyagw', // attendance_date
  classLink: 'fldDemovHFTpZsbKZ', // class_linked
  detail: 'fldDemorSfWeITcDx', // attendance_detail
  enrollment: 'fldDemokhjzjzRaPH', // enrollment_linked
  autonumber: 'fldDemoHFKmCSoJPn', // AutoID
});
/** Never requested, whatever any setting says. */
export const FORBIDDEN_FIELDS = Object.freeze(['fldDemoDlyHcBZZkA' /* attendance_code */, 'fldDemoQcwuFVMfVf' /* student_name_as_text_field */, 'fldDemoBeGIzUWuPV' /* note: promotion date & onwards not transferred */]);
const UNMARKED = 'Unmarked'; // neither box ticked
/** Where "present" comes from. */
export const STATUS_SOURCES = Object.freeze({
  // present_yes_no + absent_yes_no: the same two checkboxes the iPad attendance screen reads and writes.
  checkbox: Object.freeze({
    fields: Object.freeze(['fldDemoRJZCnyniBR', 'fldDemokyOGSvrdpy']),
    read: (f) => (f.fldDemoRJZCnyniBR === true ? 'Present' : f.fldDemokyOGSvrdpy === true ? "Absent (or Class Hasn't Happened Yet)" : UNMARKED),
  }),
});
export const WINDOW_DAYS = 90;
export const CACHE_MS = 15 * 60_000;
export const BATCH = 15; // 10-20 per the GO
export const PAGE_SIZE = 100;
export const MIN_GAP_MS = 1000; // ~1 request per second

/** Names the formula fields must still have in the schema (a rename = fail loudly, never a silent empty list). */
export const EXPECTED_NAMES = Object.freeze({ [ATT_FIELDS.student]: 'student_linked', [ATT_FIELDS.date]: 'attendance_date' });
/**
 * ALLOWLIST of attendance_detail values that count (case-insensitive, exact). Blank counts. Everything else, including any
 * choice added later (Coach, Assistant, Assisting, Junior Assistant, Hidden by Coach, PLACEHOLDER, Observing...), is out.
 */
export const ALLOWED_DETAILS = Object.freeze([
  'regular', 'new to class',
  'make up', 'makeup', 'mu - make-up', 'deprecated - mu - make-up',
  'drop in', 'drop-in', 'di - drop-in',
  'trial', 't - trial',
  'unknown (makeup, trial, supposed to be their regular?)',
]);
const ALLOWED_SET = new Set(ALLOWED_DETAILS);
export const detailAllowed = (detail) => !detail || ALLOWED_SET.has(String(detail).trim().toLowerCase());
const ATTENDED = new Set(['Present', 'Presumed Present']);

// Phase 11: assisting credits. A SEPARATE read from the attendance allowlist above: attendance_detail values that
// might count as assisting. Which of these count is a config list (FAMILY_ASSISTING_DETAILS) that is configured (default: Assisting, Junior Assistant, Assistant; Paused excluded) -- was EMPTY until
// Gabe chooses; nothing outside this set can ever be configured. 1 row = 1 credit = 1 hour.
export const ASSISTING_CHOICES = Object.freeze(['Assisting', 'Junior Assistant', 'Assistant', 'Assistant - Paused']);
export const ASSISTING_START = '2015-01-01'; // lifetime total: no 90-day window
const ASSISTING_DETAIL_NAME = 'attendance_detail';
const ABSENT = "Absent (or Class Hasn't Happened Yet)";

export function assertSafeFields(fields, table = ATT_TABLE) {
  if (table !== ATT_TABLE) throw new Error('attendance_table_refused');
  for (const f of fields) if (FORBIDDEN_FIELDS.includes(f)) throw new Error('attendance_field_refused');
}

const txt = (v) => (Array.isArray(v) ? (v.length ? txt(v[0]) : null) : v && typeof v === 'object' && 'name' in v ? String(v.name) : v == null || v === '' ? null : String(v));
const linkIds = (v) => (Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? x.id : x)).filter((x) => typeof x === 'string' && /^rec[A-Za-z0-9]{14}$/.test(x)) : []);
const addDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);

/** Make Up / Drop In / Trial / regular, from attendance_detail (old and new spellings). */
export function kindOf(detail) {
  const d = String(detail || '').toLowerCase();
  if (/^unknown|or trial/.test(d)) return 'regular';
  if (/make.?up|\bmu\b/.test(d) && !/or trial/.test(d)) return 'makeup';
  if (/drop.?in|\bdi\b/.test(d)) return 'dropin';
  if (/trial/.test(d) && !/makeup or/.test(d)) return 'trial';
  return 'regular';
}

/**
 * Raw Airtable records -> clean rows for the family's own students. Pure; every GO filter rule lives here.
 * ownIds: Set of the family's student record ids. statusOf(fields) -> status text.
 */
export function cleanRows(records, { ownIds, today, statusOf, windowDays = WINDOW_DAYS }) {
  const from = addDays(today, -windowDays);
  const keep = new Map();
  for (const r of records) {
    const f = r.fields || {};
    const students = linkIds(f[ATT_FIELDS.student]);
    const classes = linkIds(f[ATT_FIELDS.classLink]);
    const date = txt(f[ATT_FIELDS.date]);
    if (students.length !== 1 || classes.length < 1 || !date || !/^\d{4}-\d{2}-\d{2}/.test(date)) continue; // blank or multi-student
    const d = date.slice(0, 10);
    if (d > today || d < from) continue; // never future rows
    const studentId = students[0];
    if (!ownIds.has(studentId)) continue; // strictly the family's own ids (also drops coaches and stand-ins)
    const detail = txt(f[ATT_FIELDS.detail]);
    if (!detailAllowed(detail)) continue; // allowlist: anything not listed is excluded by default
    const status = String(statusOf(f) || '').trim();
    if (/^record:/i.test(status) || status === 'NA - record created in error') continue;
    let present;
    let unmarked = false;
    if (status === UNMARKED) {
      if (d >= today) continue; // today's class may not be marked yet: no cell at all
      present = false;
      unmarked = true; // past class, neither box ticked: unknown (grey), never a miss and never a streak
    } else if (ATTENDED.has(status)) present = true;
    else if (status === ABSENT) {
      if (d === today) continue; // today's class may not have happened yet
      present = false;
    } else continue; // unknown, blank or "— Select —": not counted either way
    const row = { studentId, classId: classes[0], date: d, present, kind: kindOf(detail), ...(unmarked ? { unmarked: true } : {}), auto: Number(f[ATT_FIELDS.autonumber]) || 0 };
    const key = `${studentId}|${row.classId}|${d}`;
    const prev = keep.get(key);
    // Dedupe on student+class+date: prefer Present, then marked Absent, then Unmarked; then the higher autonumber.
    const rank = (x) => (x.present ? 2 : x.unmarked ? 0 : 1);
    if (!prev || rank(row) > rank(prev) || (rank(row) === rank(prev) && row.auto > prev.auto)) keep.set(key, row);
  }
  return [...keep.values()].sort((a, b) => b.date.localeCompare(a.date) || b.auto - a.auto);
}

/**
 * Phase 11: credits from raw rows. One row = one credit, only when: exactly one student and it is the family's own, a class
 * is linked, the date is a real past/today date, attendance_detail is in the configured list, and the present box is ticked
 * (an unmarked or absent assisting row is not an hour worked). Same student+class+date counts once. Pure.
 * Returns Map<studentId, credits>.
 */
export function countAssisting(records, { ownIds, today, want, statusOf }) {
  const seen = new Set();
  const out = new Map();
  for (const r of records) {
    const f = r.fields || {};
    const students = linkIds(f[ATT_FIELDS.student]);
    const classes = linkIds(f[ATT_FIELDS.classLink]);
    const date = txt(f[ATT_FIELDS.date]);
    if (students.length !== 1 || classes.length < 1 || !date || !/^\d{4}-\d{2}-\d{2}/.test(date)) continue;
    const d = date.slice(0, 10);
    if (d > today || !ownIds.has(students[0])) continue;
    const detail = String(txt(f[ATT_FIELDS.detail]) || '').trim().toLowerCase();
    if (!detail || !want.has(detail)) continue;
    if (!ATTENDED.has(String(statusOf(f) || '').trim())) continue;
    const key = `${students[0]}|${classes[0]}|${d}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.set(students[0], (out.get(students[0]) || 0) + 1);
  }
  return out;
}

/**
 * Streak, newest first: attended regular classes, make-ups and drop-ins count; Trials never count. A missed regular
 * slot doesn't break the streak if an attended Make Up (newer than the miss) hasn't been used to cover a miss yet.
 */
export function streakOf(history) {
  const rows = [...history].sort((a, b) => b.date.localeCompare(a.date));
  let streak = 0;
  let credits = 0;
  for (const h of rows) {
    if (h.kind === 'trial' || h.unmarked) continue; // unmarked days neither break nor extend a streak
    if (h.present) {
      streak++;
      if (h.kind === 'makeup') credits++;
      continue;
    }
    if ((h.kind || 'regular') === 'regular' && credits > 0) {
      credits--;
      continue;
    }
    break;
  }
  return streak;
}

const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The reader. fetchImpl and sleep are injectable for tests. Returns null-safe results: on any failure it returns
 * { ok: false } so the screens fall back to "coming soon" instead of erroring.
 */
export function createAttendanceReader({ baseId, token, statusSource = DEFAULT_STATUS_SOURCE, fetchImpl = globalThis.fetch, now = () => Date.now(), sleep = sleepReal, log = () => {} }) {
  if (!baseId || !/^app[A-Za-z0-9]{14}$/.test(baseId)) throw new Error('FAMILY_AIRTABLE_BASE_ID missing');
  if (!token) throw new Error('FAMILY_AIRTABLE_READ_TOKEN missing');
  const src = STATUS_SOURCES[statusSource];
  if (!src) throw new Error('FAMILY_ATTENDANCE_STATUS_SOURCE not confirmed');
  const fields = [...Object.values(ATT_FIELDS), ...src.fields];
  assertSafeFields(fields);
  const cache = new Map(); // familyKey -> { at, rows }
  const inflight = new Map();
  let nextAt = 0;
  let requests = 0;

  async function throttled(url) {
    for (let attempt = 0; ; attempt++) {
      const wait = nextAt - now();
      if (wait > 0) await sleep(wait);
      nextAt = Math.max(now(), nextAt) + MIN_GAP_MS;
      requests++;
      const res = await fetchImpl(url, { method: 'GET', headers: { authorization: `Bearer ${token}` } });
      if (res.status === 429 && attempt < 3) {
        const ra = Number(res.headers?.get?.('retry-after'));
        await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 30_000 * 2 ** attempt); // Airtable asks for 30 s
        continue;
      }
      if (!res.ok) throw new Error(`airtable_${res.status}`);
      return res.json();
    }
  }

  const q = (s) => String(s).replace(/["\\]/g, '');
  const fname = (s) => String(s).replace(/[{}]/g, '');
  // Field names for filterByFormula come from the schema (metadata API, GET only, no records), once, then cached; a
  // renamed field throws so the screens fall back to "coming soon" and the log says why. Retried at most once a minute.
  let schema = null; // { student, date }
  let schemaFailAt = 0;
  async function resolveNames() {
    if (schema) return schema;
    if (schemaFailAt && now() - schemaFailAt < 60_000) throw new Error('attendance_schema_unavailable');
    try {
      const meta = await throttled(`https://api.airtable.com/v0/meta/bases/${baseId}/tables`);
      const table = (meta.tables || []).find((t) => t.id === ATT_TABLE);
      if (!table) throw new Error('attendance_table_missing_in_schema');
      const nameOfId = new Map((table.fields || []).map((f) => [f.id, f.name]));
      const out = {};
      for (const [id, expected] of Object.entries(EXPECTED_NAMES)) {
        const name = nameOfId.get(id);
        if (!name) throw new Error(`attendance_field_missing_in_schema ${expected}`);
        if (name !== expected) throw new Error(`attendance_field_renamed ${expected}`);
        out[id] = name;
      }
      schema = { student: out[ATT_FIELDS.student], date: out[ATT_FIELDS.date], detail: nameOfId.get(ATT_FIELDS.detail) || null };
      schemaFailAt = 0;
      return schema;
    } catch (e) {
      schemaFailAt = now();
      throw e;
    }
  }
  function formula(names, from, to, nm) {
    const who = names.map((n) => `FIND("${q(n)}", ARRAYJOIN({${fname(nm.student)}}, "|"))`).join(',');
    return `AND(OR(${who}),IS_AFTER({${fname(nm.date)}},"${addDays(from, -1)}"),IS_BEFORE({${fname(nm.date)}},"${addDays(to, 1)}"))`;
  }

  // Assisting: same student + date filter, plus the configured detail values ({attendance_detail}, name checked in the schema).
  function assistingFormula(names, from, to, nm, details) {
    const d = details.map((v) => `{${fname(nm.detail)}}="${q(v)}"`).join(',');
    return `AND(${formula(names, from, to, nm)},OR(${d}))`;
  }

  async function loadAssisting(students, today, details) {
    const nm = await resolveNames();
    if (nm.detail !== ASSISTING_DETAIL_NAME) throw new Error('attendance_field_renamed attendance_detail');
    const want = new Set(details.map((d) => String(d).trim().toLowerCase()));
    const records = [];
    for (let i = 0; i < students.length; i += BATCH) {
      const part = students.slice(i, i + BATCH);
      const names = [...new Set(part.map((s) => `${s.firstName || ''} ${s.lastName || ''}`.trim()).filter(Boolean))];
      if (!names.length) continue;
      let offset;
      let pages = 0;
      do {
        const qs = new URLSearchParams({ returnFieldsByFieldId: 'true', pageSize: String(PAGE_SIZE), filterByFormula: assistingFormula(names, ASSISTING_START, today, nm, details) });
        for (const f of fields) qs.append('fields[]', f);
        if (offset) qs.set('offset', offset);
        const page = await throttled(`https://api.airtable.com/v0/${baseId}/${ATT_TABLE}?${qs}`);
        records.push(...(page.records || []));
        offset = page.offset;
        pages++;
      } while (offset && pages < 20);
    }
    return countAssisting(records, { ownIds: new Set(students.map((s) => s.id)), today, want, statusOf: src.read });
  }

  async function load(students, today) {
    const from = addDays(today, -WINDOW_DAYS);
    const nm = await resolveNames();
    const records = [];
    for (let i = 0; i < students.length; i += BATCH) {
      const part = students.slice(i, i + BATCH);
      // The link field evaluates to the student's primary field ("First Last") in formulas, so the filter matches on
      // names and cleanRows() then keeps only the family's own record ids (a namesake's rows are dropped).
      const names = [...new Set(part.map((s) => `${s.firstName || ''} ${s.lastName || ''}`.trim()).filter(Boolean))];
      if (!names.length) continue;
      let offset;
      let pages = 0;
      do {
        const qs = new URLSearchParams({ returnFieldsByFieldId: 'true', pageSize: String(PAGE_SIZE), filterByFormula: formula(names, from, today, nm) });
        for (const f of fields) qs.append('fields[]', f);
        if (offset) qs.set('offset', offset);
        const page = await throttled(`https://api.airtable.com/v0/${baseId}/${ATT_TABLE}?${qs}`);
        records.push(...(page.records || []));
        offset = page.offset;
        pages++;
      } while (offset && pages < 20);
    }
    return cleanRows(records, { ownIds: new Set(students.map((s) => s.id)), today, statusOf: src.read });
  }

  return {
    fields,
    get requestCount() {
      return requests;
    },
    /**
     * Phase 11: assisting credits per student (lifetime). details = the configured list; EMPTY = no read at all (ok false).
     * Returns { ok, byStudent: Map<id, number> }. Own cache and in-flight dedupe, same throttle and guards as forFamily.
     */
    async assistingForFamily(familyKey, students, today, details) {
      const list = (details || []).filter((d) => ASSISTING_CHOICES.some((c) => c.toLowerCase() === String(d).trim().toLowerCase()));
      if (!list.length || !students.length) return { ok: false, byStudent: new Map() };
      const key = `assist|${familyKey}|${today}|${list.join(',').toLowerCase()}`;
      const hit = cache.get(key);
      if (hit && now() - hit.at < CACHE_MS) return hit.out;
      if (inflight.has(key)) return inflight.get(key);
      const p = (async () => {
        try {
          const counts = await loadAssisting(students, today, list);
          const out = { ok: true, byStudent: new Map(students.map((s) => [s.id, counts.get(s.id) || 0])) };
          cache.set(key, { at: now(), out });
          return out;
        } catch (e) {
          if (/airtable_422/.test(String(e && e.message))) schema = null;
          log(`assisting read failed ${String(e && e.message).slice(0, 60)}`);
          return { ok: false, byStudent: new Map() };
        } finally {
          inflight.delete(key);
        }
      })();
      inflight.set(key, p);
      return p;
    },
    /** students: [{ id, firstName, lastName }] of ONE family. Returns { ok, byStudent: Map<id, history[]> }. */
    async forFamily(familyKey, students, today) {
      const key = `${familyKey}|${today}`;
      const hit = cache.get(key);
      if (hit && now() - hit.at < CACHE_MS) return hit.out;
      if (inflight.has(key)) return inflight.get(key);
      const p = (async () => {
        try {
          const rows = await load(students, today);
          const byStudent = new Map(students.map((s) => [s.id, []]));
          for (const r of rows) byStudent.get(r.studentId)?.push({ date: r.date, classId: r.classId, present: r.present, kind: r.kind, ...(r.unmarked ? { unmarked: true } : {}) });
          const out = { ok: true, byStudent };
          cache.set(key, { at: now(), out });
          return out;
        } catch (e) {
          // A 422 (formula rejected) or a rename: forget the resolved names so the next read re-checks the schema.
          if (/airtable_422/.test(String(e && e.message))) schema = null;
          log(`attendance read failed ${String(e && e.message).slice(0, 60)}`);
          return { ok: false, byStudent: new Map() };
        } finally {
          inflight.delete(key);
        }
      })();
      inflight.set(key, p);
      return p;
    },
  };
}
