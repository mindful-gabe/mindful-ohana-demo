// Platform phase 4: drives EVERY Airtable client method once against a deterministic fixture responder and
// returns the transcript (each upstream request: method, url, body; and each method's result or error).
// The MiMA transcript is recorded to airtable-reads.golden.json BEFORE the config-driven change; after it, the
// same run must be byte-identical. Nothing here touches a network: fetchImpl is the responder.
import fs from 'node:fs';
import path from 'node:path';
import { createAirtableClient } from '../../../server/airtable.mjs';
import { CLASSES_TABLE, STUDENTS_TABLE, SF, newStudentToParts, studentSearchFormula } from '../../../server/mapping.mjs';
import { OFFICE_WRITE_FIELD_IDS } from '../../../server/officeWrites.mjs';

/** The field IDs a single-record GET returns: frozen at golden-recording time (tests/platform/phase4/fixture-field-ids.json). */
export function fixtureFieldIds(root = process.cwd()) {
  return JSON.parse(fs.readFileSync(path.join(root, 'tests/platform/phase4/fixture-field-ids.json'), 'utf8'));
}

/** Every field ID literal in server/*.mjs (the canonical MiMA schema the code speaks). */
export function serverFieldIds(root = process.cwd()) {
  const ids = new Set();
  for (const f of fs.readdirSync(path.join(root, 'server'))) {
    if (!f.endsWith('.mjs')) continue;
    for (const m of fs.readFileSync(path.join(root, 'server', f), 'utf8').matchAll(/\bfld[A-Za-z0-9]{14}\b/g)) ids.add(m[0]);
  }
  return [...ids].sort();
}

const h = (s) => { let x = 2165550161; for (const c of s) x = Math.imul(x ^ c.charCodeAt(0), 16777619) >>> 0; return x; };
/** Deterministic value for (field, record): a mix of types so the mappers see text, arrays, numbers, booleans, dates. */
export function valueFor(fid, rec) {
  const pool = [`t-${fid.slice(-4)}`, [`a-${fid.slice(-4)}`], 7, true, '2026-11-16', ['recDemoXeYncIeMWV'], [{ id: 'att000000000001', url: 'https://example.invalid/p.jpg', filename: 'p.jpg' }], '5yrs'];
  return pool[h(fid + rec) % pool.length];
}

/**
 * The fixture responder. `toCanon(id)` maps a field ID the request used to the canonical one that decides the value
 * (identity for MiMA), so a translated studio gets the same values under its own IDs.
 */
export function createResponder({ allFieldIds, toCanon = (x) => x } = {}) {
  const calls = [];
  const ok = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const rec = (id, fids) => ({ id, createdTime: '2026-11-16T00:00:00.000Z', fields: Object.fromEntries(fids.map((f) => [f, valueFor(toCanon(f), id)])) });
  async function fetchImpl(url, init = {}) {
    const method = init.method || 'GET';
    calls.push({ method, url: String(url), body: init.body ? JSON.parse(init.body) : undefined });
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    if (u.host === 'content.airtable.com') return ok({ id: parts[2], fields: { [parts[3]]: [{ id: 'att000000000009', url: 'https://example.invalid/new.jpg', filename: 'new.jpg' }] } });
    if (method === 'POST') return ok({ id: 'recDemoNew' + String(calls.length).padStart(7, '0'), createdTime: '2026-11-16T00:00:00.000Z', fields: JSON.parse(init.body).fields });
    if (method === 'PATCH') return ok({ id: parts[3], fields: JSON.parse(init.body).fields });
    if (parts.length === 4) return ok(rec(parts[3], allFieldIds));
    const fids = u.searchParams.getAll('fields[]');
    const formula = u.searchParams.get('filterByFormula') || '';
    const ids = [...formula.matchAll(/RECORD_ID\(\)='(rec[A-Za-z0-9]{14})'/g)].map((m) => m[1]);
    const recIds = ids.length ? ids : ['recDemowHMwUrEzTu', 'recDemoleBFONCBXM'];
    return ok({ records: recIds.map((id) => rec(id, fids.length ? fids : allFieldIds)) });
  }
  return { fetchImpl, calls };
}

const S1 = 'recDemoSEATCbMNds';
const S2 = 'recDemozlAHLGvIOC';
const A1 = 'recDemoxmVKPYEoVK';
const C1 = 'recDemoixXtlpeFhy';

/** Runs every client method in a fixed order; returns [{ step, calls, result | error }]. */
export async function runAllReads(cfg, responder, { tables = { students: STUDENTS_TABLE, classes: CLASSES_TABLE } } = {}) {
  const client = createAirtableClient(cfg, { fetchImpl: responder.fetchImpl, limiter: (fn) => fn() });
  const steps = [
    ['classInfo', () => client.classInfo([C1, 'recDemonFwtvECYya'])],
    ['studentCounts', () => client.studentCounts([S1, S2])],
    ['studentFacts', () => client.studentFacts([S1, S2])],
    ['attendanceRow', () => client.attendanceRow(A1)],
    ['studentRecord', () => client.studentRecord(S1, [SF.name, SF.first, SF.photo])],
    ['enrollmentRecords', () => client.enrollmentRecords(['recDemoLCVepbUxbz'])],
    ['studentRows', () => client.studentRows('Kai Sample')],
    ['rosterWindowRows', () => client.rosterWindowRows(['Kai Sample', 'Lani Example'])],
    ['historicalCount', () => client.historicalCount(S1, 'Kai Sample')],
    ['listByDate', () => client.listByDate('2026-11-16')],
    ['patchAttendance', () => client.patchAttendance(A1, { present: true })],
    ['hideAttendance', () => client.hideAttendance(A1)],
    ['searchStudents', () => client.searchStudents(studentSearchFormula('ka', { mode: 'starts' }))],
    ['uploadMainPhoto', () => client.uploadMainPhoto(S1, 'AAAA', 'image/jpeg', 'kai.jpg')],
    ['recordExistsStudent', () => client.recordExists(tables.students, S1)],
    ['recordExistsClass', () => client.recordExists(tables.classes, C1)],
    ['setStudent', () => client.setStudent(A1, S2)],
    ['createWalkIn', () => client.createWalkIn({ studentId: S1, classId: C1, date: '2026-11-16' }, '2026-11-16')],
    ['guardiansOfStudent', () => client.guardiansOfStudent(S1)],
    ['createNewStudent', () => client.createNewStudent(newStudentToParts({ classId: C1, date: '2026-11-16', firstName: 'Sample', lastName: 'Student', guardianName: 'Pat Example', guardianPhone: '8085550100' }, '2026-11-16'))],
    ['officeStudents', () => client.officeStudents()],
    ['retentionStudents', () => client.retentionStudents()],
    ['retentionEnrollments', () => client.retentionEnrollments()],
    ['retentionWindowRows', () => client.retentionWindowRows(`IS_AFTER({attendance_date}, DATEADD(TODAY(), -31, 'days'))`)],
    ['officeStudentFields', () => client.officeStudentFields(S1)],
    ['patchOfficeStudent', () => client.patchOfficeStudent(S1, { [OFFICE_WRITE_FIELD_IDS[0]]: 'Sample note' })],
    ['notesToRenee', () => client.notesToRenee()],
    ['getRecord', () => client.getRecord(A1)],
    // v1.9.4 (merged from test after the golden was recorded): Office > Memberships reads. Not in the golden file;
    // checked by the Sample Dojo equivalence test (MiMA's translator is null, so its requests are as built).
    ['membershipRecords', () => client.membershipRecords()],
    ['billableEnrollments', () => client.billableEnrollments()],
    ['studentNames', () => client.studentNames([S1, S2])],
    ['guardianNames', () => client.guardianNames(['recDemoXeYncIeMWV'])],
  ];
  const out = [];
  for (const [step, fn] of steps) {
    const before = responder.calls.length;
    let result;
    let error;
    try {
      result = await fn();
      if (result instanceof Map) result = { map: [...result.entries()] };
    } catch (e) {
      error = `${e.code || e.name}: ${e.message}`;
    }
    out.push({ step, calls: responder.calls.slice(before), ...(error ? { error } : { result: result === undefined ? null : result }) });
  }
  return out;
}
