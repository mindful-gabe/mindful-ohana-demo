import { expect, it, vi } from 'vitest';
import { adminPersonLineEnabled, createAdminPersonLineHandler, isAllowedPortraitUrl } from '../netlify/admin/adminPersonLine';
import { ageFromBirthdate } from '../netlify/admin/studentAge';
// @ts-expect-error existing schema module is plain JavaScript
import { STUDENT_DATA_FIELDS } from '../netlify/admin/dataViewFields.mjs';
import { createAdminData } from '../netlify/functions/admin-app';
// @ts-expect-error existing mapping module is plain JavaScript
import { CLS, ENR, GUARDIAN_LINKS, NEW_GUARDIAN, SF, STU } from '../server/mapping.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error existing fixture is plain JavaScript
import { adminFixture, sampleId, classId } from './interaction/admin-fixture.mjs';

it('joins student age, both guardian link directions and current enrollments without contact information', async () => {
  const guardian = 'recDemoXcDOqBujWe';
  const siblingGuardian = 'recDemoYUKDfuNvws';
  const enrollment = (id: string, status: string, first: string, last?: string) => ({ id, fields: {
    fldDemoTYEQJkdOCx: [sampleId], [ENR.classLink]: [classId],
    [ENR.status]: status, [ENR.firstDay]: first, [ENR.lastDay]: last,
  } });
  const readGuardians = vi.fn().mockResolvedValue({ complete: true, records: [
    { id: guardian, fields: { [NEW_GUARDIAN.first]: 'Sam', [NEW_GUARDIAN.last]: 'Sample', [NEW_GUARDIAN.students]: [sampleId], [NEW_GUARDIAN.email]: 'family@example.invalid' } },
    { id: siblingGuardian, fields: { [NEW_GUARDIAN.first]: 'Alex', [NEW_GUARDIAN.last]: 'Sample', [NEW_GUARDIAN.students]: [sampleId] } },
  ] });
  const db = createAdminData({
    adminStudents: async () => ({ complete: true, records: [{ id: sampleId, fields: {
      [SF.name]: 'Sample Student', [SF.last]: 'Student', [SF.enrolled]: 'yes', [STUDENT_DATA_FIELDS.dob]: '2017-04-10', [GUARDIAN_LINKS[0]]: [guardian],
    } }] }),
    adminClasses: async () => ({ complete: true, records: [{ id: classId, fields: { [CLS.name]: 'ID_01 - Monday - Minis' } }] }),
    adminEnrollments: async () => ({ complete: true, records: [
      enrollment('current', 'Enrolled!', '2026-03-01'),
      enrollment('ended', 'Enrolled!', '2025-01-01', '2026-03-04'),
      enrollment('future', 'Enrolled!', '2027-01-01'),
      enrollment('no-spot', 'Enrolled! (Spot not held)', '2026-03-01'),
    ] }),
    adminGuardians: readGuardians,
  } as unknown as Parameters<typeof createAdminData>[0], '');
  expect(await db.studentDirectory('2026-11-21')).toEqual([{
    id: sampleId, name: 'Sample Student', lastName: 'Student', age: 9, birthMonth: '2017-04', dobMissing: false,
    enrollmentCount: 1, enrolled: true, types: [], rank: '', photos: [], startedOn: null, guardians: ['Sam Sample', 'Alex Sample'],
    enrollments: [{ id: 'current', classId, className: 'Monday Minis', firstDay: '2026-03-01', lastDay: null }],
  }]);
  expect(readGuardians).toHaveBeenCalledWith([NEW_GUARDIAN.first, NEW_GUARDIAN.last, NEW_GUARDIAN.students]);
});

it('refuses write methods and anonymous personal sessions before reading the directory', async () => {
  const fixture = adminFixture();
  expect((await fixture.request('students', { device: false })).status).toBe(401);
  expect((await fixture.request('students', { coach: false })).status).toBe(403);
  expect((await fixture.request('students', { personal: false })).status).toBe(403);
  expect((await fixture.request('students', { method: 'POST' })).status).toBe(405);
  expect(fixture.calls).toHaveLength(0);
});

it('computes completed years on the studio date and limits DOB to year and month', () => {
  expect(ageFromBirthdate('2017-04-10', '2026-11-21')).toEqual({ age: 9, birthMonth: '2017-04', dobMissing: false });
  expect(ageFromBirthdate('2017-11-22', '2026-11-21').age).toBe(8);
  expect(ageFromBirthdate(null, '2026-11-21')).toEqual({ age: null, birthMonth: null, dobMissing: true });
});

it('includes allowlisted Airtable photos and earliest startedOn without inventing missing dates', async () => {
  const validThumb = 'https://v5.airtableusercontent.com/sample/thumb-large.jpg';
  const validDl = 'https://dl.airtable.com/.attachments/sample/full.jpg';
  const db = createAdminData({
    adminStudents: async () => ({ complete: true, records: [
      {
        id: 'recDemoDNbPOgFltb',
        fields: {
          [SF.name]: 'Koa Sample', [SF.last]: 'Sample', [SF.enrolled]: 'yes', [SF.rank]: 'Gray Belt',
          [SF.photo]: [
            { id: 'attBadHost', url: 'https://cdn.example.invalid/not-airtable.jpg' },
            { id: 'attBadHttp', url: 'http://v5.airtableusercontent.com/insecure.jpg' },
            { id: 'attBadPort', url: 'https://v5.airtableusercontent.com:8443/port.jpg' },
            { id: 'attBadAuth', url: 'https://user@example.com/auth.jpg' },
            { id: 'attOld', url: validDl },
            { id: 'attNew', url: 'https://v5.airtableusercontent.com/sample/full.jpg', thumbnails: { large: { url: validThumb } } },
          ],
          [STU.firstDayCurrent]: ['2025-05-01'],
          [STU.firstDayPrevious]: ['2024-02-15'],
          [STU.firstDayLegacy]: '2024-08-01',
        },
      },
      {
        id: 'recDemoubopAVWvWi',
        fields: {
          [SF.name]: 'Nalu Empty', [SF.last]: 'Empty', [SF.enrolled]: 'no',
        },
      },
    ] }),
    adminClasses: async () => ({ complete: true, records: [] }),
    adminEnrollments: async () => ({ complete: true, records: [] }),
    adminGuardians: async () => ({ complete: true, records: [] }),
  } as unknown as Parameters<typeof createAdminData>[0], '');

  const rows = await db.studentDirectory('2026-11-28');
  const koa = rows.find((r) => r.id === 'recDemoDNbPOgFltb')!;
  const nalu = rows.find((r) => r.id === 'recDemoubopAVWvWi')!;
  expect(koa.rank).toBe('Gray Belt');
  expect(koa.startedOn).toBe('2024-02-15');
  expect(koa.photos).toEqual([
    { id: 'attOld', url: validDl },
    { id: 'attNew', url: validThumb },
  ]);
  expect(nalu.rank).toBe('');
  expect(nalu.startedOn).toBeNull();
  expect(nalu.photos).toEqual([]);
  expect(isAllowedPortraitUrl('https://v5.airtableusercontent.com/ok.png')).toBe('https://v5.airtableusercontent.com/ok.png');
  expect(isAllowedPortraitUrl('https://dl.airtable.com/ok.png')).toBe('https://dl.airtable.com/ok.png');
  expect(isAllowedPortraitUrl('http://dl.airtable.com/no.png')).toBeNull();
  expect(isAllowedPortraitUrl('https://evil.example.invalid/no.png')).toBeNull();
});

it('gates MIMA_ADMIN_PERSON_LINE ON in TEST, OFF in LIVE, honoring explicit overrides and MIMA_FLAG_DEFAULTS=0', async () => {
  expect(adminPersonLineEnabled({}, 'test')).toBe(true);
  expect(adminPersonLineEnabled({}, 'production')).toBe(false);
  expect(adminPersonLineEnabled({ MIMA_ADMIN_PERSON_LINE: '0' }, 'test')).toBe(false);
  expect(adminPersonLineEnabled({ MIMA_ADMIN_PERSON_LINE: 'off' }, 'test')).toBe(false);
  expect(adminPersonLineEnabled({ MIMA_ADMIN_PERSON_LINE: '1' }, 'production')).toBe(true);
  expect(adminPersonLineEnabled({ MIMA_ADMIN_PERSON_LINE: '1', MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(true);
  expect(adminPersonLineEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);

  const now = Date.parse('2026-11-28T20:00:00Z');
  const pinHash = hashPin('4812');
  const baseEnv = {
    MIMA_ADMIN_APP: '1', AIRTABLE_PROFILE: 'test', SESSION_SECRET: 'FAKE_SESSION_SECRET_'.repeat(3),
    AIRTABLE_PAT: 'patFAKEfixture.fake', MIMA_STUDIO_PIN_HASH: pinHash, MIMA_COACH_PIN_HASH: pinHash,
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe', MIMA_REVIEWER_GABE_PIN_HASH: pinHash,
  };
  const cfg = loadSecureConfig(baseEnv);
  const fetchImpl = vi.fn(async () => { throw new Error('No outbound calls'); });
  const handler = createAdminPersonLineHandler({ env: baseEnv, store: memoryStore(), fetchImpl, now: () => now });
  const tok = (role: string, sub?: string) => signSession({ role, sub, gymId: cfg.gymId, now }, cfg.secret).token;
  const headers = { Authorization: `Bearer ${tok('device')}`, 'X-Coach-Token': tok('coach'), 'X-Reviewer-Token': tok('reviewer', 'gabe') };

  const ok = await handler(new Request('https://mima.example/admin-api/admin-person-line/status', { headers }));
  expect(ok.status).toBe(200);
  expect(ok.headers.get('cache-control')).toBe('no-store');
  expect(await ok.json()).toEqual({ enabled: true });

  expect((await handler(new Request('https://mima.example/admin-api/admin-person-line/status', { method: 'POST', headers }))).status).toBe(405);
  expect((await handler(new Request('https://mima.example/admin-api/admin-person-line/status?x=1', { headers }))).status).toBe(400);
  expect((await handler(new Request('https://mima.example/admin-api/admin-person-line/status'))).status).toBe(401);
  expect(fetchImpl).not.toHaveBeenCalled();
});
