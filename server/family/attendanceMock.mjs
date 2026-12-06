// Dev/test only: a fake Airtable "list records" endpoint for Current_Attendances built from the MADE-UP fixture
// families, with the real table's quirks mixed in (duplicates, future rows, staff rows, multi-student rows,
// unknown/"record:" statuses, rows for other students). Never used in production.
import { ATT_FIELDS, ATT_TABLE, FORBIDDEN_FIELDS } from './attendanceHistory.mjs';

const PRESENT = 'fldDemoRJZCnyniBR';
const ABSENT = 'fldDemokyOGSvrdpy';
const addDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);

let auto = 50000;
function row(studentIds, classId, date, { present = false, absent = false, detail = null, id } = {}) {
  auto++;
  const f = { [ATT_FIELDS.student]: studentIds, [ATT_FIELDS.classLink]: classId ? [classId] : [], [ATT_FIELDS.date]: date, [ATT_FIELDS.autonumber]: auto, [PRESENT]: present, [ABSENT]: absent };
  if (detail) f[ATT_FIELDS.detail] = detail;
  return { id: id || `recATT${String(auto).padStart(11, '0')}`, createdTime: '2026-01-01T00:00:00.000Z', fields: f };
}

/** Records for every fixture student: their history plus quirks. */
export function quirkyAttendanceRecords(fixture, today) {
  auto = 50000;
  const out = [];
  const makeupClass = fixture.classes.find((c) => c.code === 'ID_99')?.id || fixture.classes[0].id;
  for (const s of fixture.students) {
    for (const h of s.history || []) out.push(row([s.id], h.classId, h.date, { present: h.present, absent: !h.present }));
    const cls = s.enrollments?.[0]?.classId || makeupClass;
    // future rows ("Absent (or Class Hasn't Happened Yet)")
    out.push(row([s.id], cls, addDays(today, 6), { absent: true }));
    // today's class, not marked yet
    out.push(row([s.id], cls, today, { absent: true }));
    // a duplicate of the newest history row, marked absent with a lower autonumber
    const h0 = (s.history || [])[0];
    if (h0) {
      const dup = row([s.id], h0.classId, h0.date, { absent: true });
      dup.fields[ATT_FIELDS.autonumber] = 1;
      out.unshift(dup);
    }
    // a row with neither box ticked (unknown status)
    out.push(row([s.id], cls, addDays(today, -40), {}));
  }
  const mia = fixture.students.find((s) => s.firstName === 'Mia');
  if (mia) {
    // Mia missed one Tuesday and made it up two days later: the Make Up covers the missed slot.
    const missed = (mia.history || []).find((h) => !h.present);
    if (missed) out.push(row([mia.id], makeupClass, addDays(missed.date, 2), { present: true, detail: 'Make Up' }));
    out.push(row([mia.id], makeupClass, addDays(today, -3), { present: true, detail: 'Drop In' }));
    // Mia helping in a Mini Ninjas class as staff: never counted.
    out.push(row([mia.id], fixture.classes[0].id, addDays(today, -2), { present: true, detail: 'Assistant' }));
    // Phase 11 assisting quirks: two Junior Assistant hours, a paused one, an unmarked one, an absent one, a duplicate, a future one.
    out.push(row([mia.id], fixture.classes[0].id, addDays(today, -9), { present: true, detail: 'Junior Assistant' }));
    out.push(row([mia.id], fixture.classes[0].id, addDays(today, -16), { present: true, detail: 'Junior Assistant' }));
    out.push(row([mia.id], fixture.classes[0].id, addDays(today, -23), { present: true, detail: 'Assistant - Paused' }));
    out.push(row([mia.id], fixture.classes[0].id, addDays(today, -30), { detail: 'Assisting' })); // neither box: unmarked
    out.push(row([mia.id], fixture.classes[0].id, addDays(today, -37), { absent: true, detail: 'Assisting' }));
    out.push(row([mia.id], fixture.classes[0].id, addDays(today, -9), { present: true, detail: 'Junior Assistant' })); // duplicate of the -9 row
    out.push(row([mia.id], fixture.classes[0].id, addDays(today, 7), { present: true, detail: 'Assistant' })); // future
  }
  const kai = fixture.students.find((s) => s.firstName === 'Kai');
  if (kai && mia) out.push(row([mia.id, kai.id], makeupClass, addDays(today, -5), { present: true })); // two students on one row
  const noa = fixture.students.find((s) => s.firstName === 'Noa');
  if (noa) out.push(row([noa.id], fixture.classes[2].id, addDays(today, -9), { present: true, detail: 'Trial' }));
  const other = fixture.students.find((s) => s.firstName === 'Other');
  if (other) out.push(row([other.id], fixture.classes[0].id, addDays(today, -1), { present: true }));
  out.push(row([], fixture.classes[0].id, addDays(today, -1), { present: true })); // blank student
  out.push(row([mia?.id || 'recDemoSTUnobodyX'], null, addDays(today, -1), { present: true })); // blank class
  return out;
}

/**
 * fetchImpl for createAttendanceReader. Rejects non-GET, other tables and forbidden fields with 400/403 like a
 * real API would, filters by the names in the formula, and pages at pageSize.
 */
export function createMockAttendanceFetch(fixture, today, { failWith = null, failMeta = null, renames = {}, reject422 = false } = {}) {
  const records = quirkyAttendanceRecords(fixture, today);
  const nameOf = new Map(fixture.students.map((s) => [s.id, `${s.firstName} ${s.lastName}`]));
  const calls = [];
  const metaCalls = []; // schema reads (names only), kept apart from record reads
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const isMeta = /\/v0\/meta\//.test(u.pathname);
    (isMeta ? metaCalls : calls).push({ method: init.method || 'GET', url: u });
    const json = (status, body) => ({ ok: status < 300, status, headers: { get: () => null }, json: async () => body });
    if ((init.method || 'GET') !== 'GET') return json(405, { error: 'NOT_ALLOWED' });
    if (/\/v0\/meta\/bases\/[^/]+\/tables$/.test(u.pathname)) {
      if (failMeta) return json(failMeta, { error: 'MOCK_META' });
      // schema only: ids and names, no records
      return json(200, { tables: [{ id: ATT_TABLE, name: 'Current_Attendances', fields: [['student', 'student_linked'], ['date', 'attendance_date'], ['classLink', 'class_linked'], ['detail', 'attendance_detail']].map(([k, n]) => ({ id: ATT_FIELDS[k], name: renames[ATT_FIELDS[k]] || n })) }] });
    }
    if (!u.pathname.endsWith('/' + ATT_TABLE)) return json(403, { error: 'TABLE_REFUSED' });
    const fields = u.searchParams.getAll('fields[]');
    if (fields.some((f) => FORBIDDEN_FIELDS.includes(f)) || /attendance_code/.test(u.search)) return json(400, { error: 'FORBIDDEN_FIELD' });
    if (failWith) return json(failWith, { error: 'MOCK' });
    const fm = u.searchParams.get('filterByFormula') || '';
    if (reject422 || /\{fld[A-Za-z0-9]{14}\}/.test(fm)) return json(422, { error: 'INVALID_FILTER_BY_FORMULA' }); // field ids in a formula are rejected like Airtable does
    const formula = u.searchParams.get('filterByFormula') || '';
    const names = [...formula.matchAll(/FIND\("([^"]+)"/g)].map((m) => m[1]);
    const dets = [...formula.matchAll(/\{attendance_detail\}="([^"]+)"/g)].map((m) => m[1]);
    const hit = records.filter((r) => r.fields[ATT_FIELDS.student].some((id) => names.includes(nameOf.get(id))) && (!dets.length || dets.includes(r.fields[ATT_FIELDS.detail])));
    const size = Number(u.searchParams.get('pageSize')) || 100;
    const start = Number(u.searchParams.get('offset') || 0);
    const page = hit.slice(start, start + size).map((r) => ({ ...r, fields: Object.fromEntries(Object.entries(r.fields).filter(([k]) => fields.includes(k))) }));
    return json(200, { records: page, ...(start + size < hit.length ? { offset: String(start + size) } : {}) });
  };
  return { fetchImpl, calls, metaCalls, records };
}
