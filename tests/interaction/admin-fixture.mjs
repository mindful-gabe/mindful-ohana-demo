// The loopback roster harness issues synthetic sessions. Reuse its fixture key
// in this Node-only adapter so the real admin handler can verify those sessions.
import { randomInt } from 'node:crypto';
import { createAdminAirtable, createAdminData, createAdminHandler } from '../../netlify/functions/admin-app.ts';
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../../server/secure.mjs';
import { CLS, ENR, F, GUARDIANS_TABLE, GUARDIAN_LINKS, HIST, NEW_GUARDIAN, SF, STU } from '../../server/mapping.mjs';
import { BM, BILLING_MEMBERSHIPS_TABLE } from '../../server/memberships.mjs';
import { SALE_ITEMS } from '../../server/purchases.mjs';
import { createFakeAirtable } from '../../scripts/fake-airtable.mjs';
import { ENROLLMENT_DATA_FIELDS, STUDENT_DATA_FIELDS } from '../../netlify/admin/dataViewFields.mjs';
import { origin, rosterTime, sampleStudent } from './fixture.mjs';

export const classId = 'recDemoZdVtVJSHAA';
export const otherClassId = 'recDemorqqVQtBXko';
export const sampleId = 'recDemonINWPdmjUt';
const studentB = 'recDemoWqsYbmhPEg';
const enrollment = 'recDemoDKrFIWBwhy';
const guardianId = 'recDemoXeYncIeMWV';

// v1.14.25: the harness's server clock = rosterTime + the wall time since it started (tests/interaction/harness.mjs). The Admin
// handler used a FROZEN rosterTime + 5 min, so once the suite had run ~10 minutes the harness's coach and personal sessions
// looked issued in the future and Admin said "This coach session cannot open MiMA Admin". Advance with the wall clock too.
const SUITE_START = Date.now();
export function adminFixture({ enabled = true, fullStudent = false, mockSquare = false, reviewRosters = false } = {}) {
  const now = Date.parse(rosterTime);
  const pinHash = hashPin(String(randomInt(1000, 10_000)));
  const squareLocation = 'sample-store';
  const env = {
    ...(mockSquare ? { SQUARE_ACCESS_TOKEN: 'fixture-only', SQUARE_LOCATION_ID: squareLocation } : {}),
    SESSION_SECRET: 'r'.repeat(48), AIRTABLE_PAT: 'patFAKEfakeFAKE00.fake', AIRTABLE_PROFILE: 'test',
    MIMA_LOCAL_HARNESS: '1', MIMA_ADMIN_APP: enabled ? '1' : '0',
    MIMA_STUDIO_PIN_HASH: pinHash, MIMA_COACH_PIN_HASH: pinHash, MIMA_REVIEWER_GABE_PIN_HASH: pinHash,
  };
  const cfg = loadSecureConfig(env);

  function current(index, date, cls, mark, { student = sampleId, detail = 'Regular' } = {}) {
    return { id: `recATT${String(index).padStart(11, '0')}`, fields: {
      [F.date]: date, [F.student]: [student], [F.classLink]: [cls], [F.enrollment]: [enrollment],
      [F.present]: mark === 'present', [F.absent]: mark === 'absent', [F.detail]: detail,
    } };
  }

  const records = [
    current(1, '2026-11-19', classId, 'present'),
    current(2, '2026-11-12', classId, 'absent'),
    current(3, '2026-11-13', classId, 'unmarked'),
    current(4, '2026-11-17', otherClassId, 'present'),
    current(5, '2026-11-19', classId, 'present', { student: studentB }),
    current(6, '2026-11-14', classId, 'present', { detail: 'Coach' }),
    current(7, '2026-11-15', classId, 'present', { detail: 'Hidden by Coach' }),
  ];
  const linkedStudent = fullStudent ? {
    [GUARDIAN_LINKS[0]]: [guardianId], [SF.enrolled]: 'yes', [SF.first]: 'Sample Kid', [SF.last]: 'Alpha', [STUDENT_DATA_FIELDS.dob]: '2017-04-10',
    [STU.enrollments]: [enrollment], fldDemorhALfUABLK: records.filter((row) => row.fields[F.student].includes(sampleId) &&
      row.fields[F.classLink].includes(classId)).map(({ id }) => id),
    fldDemoMlrKOKKOfL: ['recDemoqjGaDvKxMr', 'recDemoxaKDnJYACs', 'recDemocvhMkEfBnZ'],
  } : {};
  const reviewStudents = reviewRosters ? [[classId, 5], [otherClassId, 8]].flatMap(([classId, count]) =>
    Array.from({ length: count }, (_, i) => ({
      classId,
      label: `Sample Roster ${classId === otherClassId ? 'Tue' : 'Thu'} ${i + 1}`,
    }))).map((row, index) => ({
      ...row,
      studentId: `recSTUreview${String(index).padStart(5, '0')}`,
      enrollmentId: `recENRreview${String(index).padStart(5, '0')}`,
    })) : [];
  const fake = createFakeAirtable(cfg, { records, tables: {
    [GUARDIANS_TABLE]: fullStudent ? [{ id: guardianId, fields: {
      [NEW_GUARDIAN.first]: 'Sample', [NEW_GUARDIAN.last]: 'Guardian',
      [NEW_GUARDIAN.students]: [sampleId, studentB], [NEW_GUARDIAN.phone]: '202-555-0143',
      [NEW_GUARDIAN.email]: 'family@example.invalid',
    } }] : [],
    ...(fullStudent ? { [BILLING_MEMBERSHIPS_TABLE]: [{ id: 'recDemoUajOZQzFfj', fields: {
      [BM.name]: 'Sample Family Plan', [BM.status]: 'Active', [BM.monthlyRate]: 125, [BM.billingSystem]: 'Spark',
      [BM.members]: [sampleId, studentB], [BM.enrollments]: [enrollment],
    } }] } : {}),
    tblDemoSCRuFZWgTH: [
      { id: classId, fields: {
        [CLS.name]: `ID_${mockSquare ? '11' : '21'} - Thu 4pm - Samurai Squad`, [CLS.day]: 'Thursday', [CLS.active]: 'Active: Current',
        fldDemoeAtpWskDkc: 8, fldDemoRJQzaYnEnv: 6, fldDemoewNvrcSVQW: 2,
      } },
      { id: otherClassId, fields: {
        [CLS.name]: 'ID_12 - Tue 4pm - Samurai Squad', [CLS.day]: 'Tuesday', [CLS.active]: 'Active: Current',
        fldDemoeAtpWskDkc: 8, fldDemoRJQzaYnEnv: 8, fldDemoewNvrcSVQW: 0,
      } },
    ],
    tblDemouxUHCNlnbX: [{ id: enrollment, fields: {
      fldDemoTYEQJkdOCx: [sampleId], [ENR.classLink]: [classId], [ENR.status]: 'Enrolled!', ...(fullStudent ? { [ENR.firstDay]: '2026-11-10' } : {}),
    } }, ...reviewStudents.map(({ enrollmentId, studentId, classId }, index) => ({ id: enrollmentId, fields: {
      fldDemoTYEQJkdOCx: [studentId], [ENR.classLink]: [classId], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2026-11-10',
      ...(index === 0 ? { [ENROLLMENT_DATA_FIELDS.pauseStart]: '2026-11-12', [ENROLLMENT_DATA_FIELDS.pauseEnd]: '2026-11-26' } : {}),
    } }))],
    tblDemoYbCKcAQWGf: [
      { id: sampleId, fields: { [SF.name]: sampleStudent, ...linkedStudent } },
      { id: studentB, fields: { [SF.name]: 'Sample Kid Bravo' } },
      ...reviewStudents.map(({ studentId, label }) => ({ id: studentId, fields: {
        [SF.name]: label, [SF.enrolled]: 'yes', [STUDENT_DATA_FIELDS.dob]: '2017-04-10',
      } })),
    ],
    tblDemopToUGowiRc: [
      { id: 'recDemoqjGaDvKxMr', fields: {
        [HIST.date]: '2026-11-05', [HIST.student]: [sampleId], fldDemoHYolvbSxMG: [classId], [HIST.code]: 'CREDIT', fldDemotFuCEdMxQY: 6,
      } },
      { id: 'recDemoxaKDnJYACs', fields: {
        [HIST.date]: '2026-11-19', [HIST.student]: [sampleId], fldDemoHYolvbSxMG: [classId], [HIST.code]: 'N',
      } },
      { id: 'recDemocvhMkEfBnZ', fields: {
        [HIST.date]: '2026-11-06', [HIST.student]: [sampleId], fldDemoHYolvbSxMG: [classId],
        [HIST.code]: "Absent (or Class Hasn't Happened Yet)",
      } },
    ],
  } });

  const fetchImpl = (url, init) => {
    const request = new URL(url);
    if (mockSquare && request.origin === 'https://connect.squareup.com' && init?.method === 'GET') {
      const item = SALE_ITEMS.find(({ squareId }) => squareId && request.pathname === `/v2/catalog/object/${squareId}`);
      if (item) {
        const isClass = /^ID_\d+$/.test(item.key);
        return Response.json({ object: { item_data: { variations: [{
          id: `sample-${item.key}`,
          item_variation_data: {
            pricing_type: 'FIXED_PRICING', price_money: { amount: isClass ? 8500 : 3000, currency: 'USD' },
            track_inventory: true,
          },
        }] } } });
      }
      const variation = /^\/v2\/inventory\/(sample-[\w-]+)$/.exec(request.pathname)?.[1];
      if (variation && request.searchParams.get('location_ids') === squareLocation) {
        const quantity = variation === 'sample-ID_11' ? '2' : '1';
        return Response.json({ counts: [{ catalog_object_id: variation, location_id: squareLocation, state: 'IN_STOCK', quantity }] });
      }
      throw new Error('Unknown Square fixture request');
    }
    if (request.origin !== 'https://api.airtable.com' || init?.method !== 'GET') {
      throw new Error('Unexpected request in admin interaction fixture');
    }
    return fake.fetch(url, init);
  };
  const data = createAdminData(createAdminAirtable(cfg, fetchImpl, (run) => run()), cfg.fields.absent);
  // Allow for elapsed loopback server time across the six browser cases.
  const handle = createAdminHandler({ env, now: () => now + 5 * 60_000 + (Date.now() - SUITE_START), store: memoryStore(), fetchImpl, data });
  const signed = (role, sub) => signSession({ role, sub, gymId: cfg.gymId, now }, env.SESSION_SECRET).token;
  const request = (path, { method = 'GET', personal = true, device = true, coach = true } = {}) => handle(new Request(`${origin}/admin-api/${path}`, {
    method,
    headers: {
      ...(device ? { Authorization: `Bearer ${signed('device')}` } : {}),
      ...(coach ? { 'X-Coach-Token': signed('coach') } : {}),
      ...(personal ? { 'X-Reviewer-Token': signed('reviewer', 'gabe') } : {}),
    },
  }));
  return { handle, request, calls: fake.calls };
}
