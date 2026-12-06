/** @vitest-environment node */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  buildFamiliesDirectory,
  createFamiliesDirectoryHandler,
  familiesDirectoryEnabled,
} from '../netlify/admin/familiesDirectory';
import { createAdminAirtable } from '../netlify/functions/admin-app';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, GUARDIAN_FIELDS, GUARDIAN_LINKS, NEW_GUARDIAN, SF, STU } from '../server/mapping.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { BILLING_MEMBERSHIPS_TABLE, BM } from '../server/memberships.mjs';
// @ts-expect-error existing schema module is plain JavaScript
import { STUDENT_DATA_FIELDS } from '../netlify/admin/dataViewFields.mjs';
import {
  collectFamilyClassOptions,
  familyIssues,
  filterFamilies,
  type FamiliesFilters,
} from '../src/admin/familiesDirectoryTypes';

const now = Date.parse('2026-11-28T20:00:00Z'); // 2026-11-28 10:00 AM HST
const today = '2026-11-28';
const id = (tag: string) => `recFam${tag.padEnd(11, '0')}`;

// Entirely synthetic signing configuration, never real credentials or contacts.
const pinHash = hashPin('fxc9182');
const baseEnv: NodeJS.ProcessEnv = {
  NETLIFY: 'true',
  MIMA_ADMIN_APP: '1',
  AIRTABLE_PROFILE: 'test',
  SESSION_SECRET: 'famfixture'.repeat(6),
  AIRTABLE_PAT: 'patFAKEfamfixture.fake',
  MIMA_STUDIO_PIN_HASH: pinHash,
  MIMA_COACH_PIN_HASH: pinHash,
  MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,renee:Office:Renee,coach:Coach:Sample Coach',
  MIMA_ADMIN_PEOPLE: 'gabe,renee',
  MIMA_REVIEWER_GABE_PIN_HASH: pinHash,
  MIMA_REVIEWER_RENEE_PIN_HASH: pinHash,
  MIMA_REVIEWER_COACH_PIN_HASH: pinHash,
};

function syntheticInput() {
  const classes = [
    { id: id('clsMon'), fields: { [CLS.name]: '#01 - Mon 4:00 PM Samurai Squad', [CLS.simpleName]: 'Mon 4:00 PM Samurai Squad', [CLS.day]: 'Monday', [CLS.active]: 'Active: Current' } },
    { id: id('clsTue'), fields: { [CLS.name]: '#02 - Tue 3:10 PM Little Ninjas', [CLS.simpleName]: 'Tue 3:10 PM Little Ninjas', [CLS.day]: 'Tuesday', [CLS.active]: 'Active: Current' } },
    { id: id('clsCred'), fields: { [CLS.name]: '#14 - CREDIT - Kids JJ', [CLS.simpleName]: 'Credit', [CLS.day]: 'Monday', [CLS.active]: 'Inactive' } },
  ];

  const students = [
    // Sibling 1 (Tanaka family): photo + legacy start date + Gray Belt
    {
      id: id('stuLani'),
      fields: {
        [SF.name]: 'Lani Tanaka',
        [SF.first]: 'Lani',
        [SF.last]: 'Tanaka',
        [SF.rank]: 'Gray Belt, 1 White Stripe',
        [SF.photo]: [{ id: 'att1', url: 'https://v5.airtableusercontent.com/sample/lani.jpg' }],
        [STUDENT_DATA_FIELDS.dob]: '2017-04-10',
        [STU.firstDayLegacy]: '2024-08-15',
        [GUARDIAN_LINKS[0]]: [id('grdKenji')],
        [GUARDIAN_FIELDS[0].relationship]: 'Dad',
      },
    },
    // Sibling 2 (Tanaka family): joined via Guardian inverse link + invalid photo URL rejected
    {
      id: id('stuKoa'),
      fields: {
        [SF.name]: 'Koa Tanaka',
        [SF.first]: 'Koa',
        [SF.last]: 'Tanaka',
        [SF.rank]: 'White Belt, 2 Stripes',
        [SF.photo]: [{ id: 'att2', url: 'https://evil.example.invalid/phish.jpg' }],
        [SF.age]: 7,
        [GUARDIAN_LINKS[0]]: [id('grdMina')],
        [GUARDIAN_FIELDS[0].relationship]: 'Mom',
      },
    },
    // Distinct family sharing the same phone as Tanaka (must NOT merge; flagged as duplicate phone)
    {
      id: id('stuMaya'),
      fields: {
        [SF.name]: 'Maya Sato',
        [SF.first]: 'Maya',
        [SF.last]: 'Sato',
        [SF.rank]: 'Yellow Belt',
        [SF.age]: 10,
        [GUARDIAN_LINKS[0]]: [id('grdYuki')],
        [GUARDIAN_FIELDS[0].relationship]: 'Mom',
      },
    },
    // Student with NO guardian linked (flagged as noGuardian)
    {
      id: id('stuNoGrd'),
      fields: {
        [SF.name]: 'Kai Solo',
        [SF.first]: 'Kai',
        [SF.last]: 'Solo',
        [SF.rank]: 'White Belt',
        [SF.age]: 11,
      },
    },
    // Trial student (excluded unless includeTrials=true)
    {
      id: id('stuTrial'),
      fields: {
        [SF.name]: 'Nalu Trial',
        [SF.first]: 'Nalu',
        [SF.last]: 'Trial',
        [SF.age]: 8,
        [GUARDIAN_LINKS[0]]: [id('grdTrial')],
        [GUARDIAN_FIELDS[0].relationship]: 'Parent',
      },
    },
  ];

  const guardians = [
    {
      id: id('grdKenji'),
      fields: {
        [NEW_GUARDIAN.first]: 'Kenji',
        [NEW_GUARDIAN.last]: 'Tanaka',
        [NEW_GUARDIAN.phone]: '202-555-0101',
        [NEW_GUARDIAN.email]: 'kenji@example.invalid',
        [NEW_GUARDIAN.students]: [id('stuLani'), id('stuKoa')],
      },
    },
    {
      id: id('grdMina'),
      fields: {
        [NEW_GUARDIAN.first]: 'Mina',
        [NEW_GUARDIAN.last]: 'Tanaka',
        [NEW_GUARDIAN.phone]: '(202) 555-0102',
        [NEW_GUARDIAN.email]: 'mina@example.invalid',
      },
    },
    {
      id: id('grdYuki'),
      fields: {
        [NEW_GUARDIAN.first]: 'Yuki',
        [NEW_GUARDIAN.last]: 'Sato',
        [NEW_GUARDIAN.phone]: '1-202-555-0101', // Same digits as Kenji Tanaka!
        [NEW_GUARDIAN.email]: '',
      },
    },
    {
      id: id('grdTrial'),
      fields: {
        [NEW_GUARDIAN.first]: 'Sam',
        [NEW_GUARDIAN.last]: 'TrialParent',
        [NEW_GUARDIAN.phone]: '',
        [NEW_GUARDIAN.email]: 'trial@example.invalid',
      },
    },
  ];

  const enrollments = [
    { id: id('enrLani1'), fields: { fldDemoTYEQJkdOCx: [id('stuLani')], [ENR.classLink]: [id('clsMon')], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2025-01-10' } },
    { id: id('enrLaniCr'), fields: { fldDemoTYEQJkdOCx: [id('stuLani')], [ENR.classLink]: [id('clsCred')], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2025-01-10' } },
    { id: id('enrKoa1'), fields: { fldDemoTYEQJkdOCx: [id('stuKoa')], [ENR.classLink]: [id('clsTue')], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2026-11-25' } },
    { id: id('enrMaya1'), fields: { fldDemoTYEQJkdOCx: [id('stuMaya')], [ENR.classLink]: [id('clsMon')], [ENR.status]: 'Enrolled! - Switching Soon', [ENR.firstDay]: '2025-05-01' } },
    { id: id('enrSolo1'), fields: { fldDemoTYEQJkdOCx: [id('stuNoGrd')], [ENR.classLink]: [id('clsTue')], [ENR.status]: 'Enrolled! - Cancelling Soon', [ENR.firstDay]: '2025-03-01' } },
    { id: id('enrTrial1'), fields: { fldDemoTYEQJkdOCx: [id('stuTrial')], [ENR.classLink]: [id('clsTue')], [ENR.status]: 'Trial', [ENR.firstDay]: '2026-11-24' } },
  ];

  const memberships = [
    // Shared family plan covering BOTH Tanaka siblings — must be deduplicated in monthly totals!
    {
      id: id('memTanaka'),
      fields: {
        [BM.name]: 'Family 2-Child Plan',
        [BM.status]: 'Active',
        [BM.monthlyRate]: 320,
        [BM.billingSystem]: 'Spark',
        [BM.members]: [id('stuLani'), id('stuKoa')],
        [BM.enrollments]: [id('enrLani1'), id('enrKoa1')],
      },
    },
    {
      id: id('memMaya'),
      fields: {
        [BM.name]: 'Single Youth Plan',
        [BM.status]: 'Active',
        [BM.monthlyRate]: 175,
        [BM.billingSystem]: 'Spark',
        [BM.members]: [id('stuMaya')],
        [BM.enrollments]: [id('enrMaya1')],
      },
    },
  ];

  return { today, classes, enrollments, students, guardians, memberships };
}

function setupHandler(overrides: NodeJS.ProcessEnv = {}, membershipsStatus = 200) {
  const env = { ...baseEnv, ...overrides };
  const cfg = loadSecureConfig(env);
  const input = syntheticInput();
  const requestedUrls: string[] = [];

  const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.method).toBe('GET');
    const urlStr = String(url);
    requestedUrls.push(urlStr);
    expect(urlStr).not.toContain('attendance_code');
    const table = new URL(urlStr).pathname.split('/').pop();
    if (table === BILLING_MEMBERSHIPS_TABLE) {
      if (membershipsStatus !== 200) return new Response('denied', { status: membershipsStatus });
      return Response.json({ records: input.memberships });
    }
    const records =
      table === 'tblDemoSCRuFZWgTH'
        ? input.classes
        : table === 'tblDemouxUHCNlnbX'
          ? input.enrollments
          : table === 'tblDemoYbCKcAQWGf'
            ? input.students
            : input.guardians;
    return Response.json({ records });
  });

  const client = createAdminAirtable(cfg, fetchImpl, (run) => run());
  const store = memoryStore();
  const handle = createFamiliesDirectoryHandler({ env, store, fetchImpl, now: () => now, client });
  const token = (role: string, sub?: string, time = now) => signSession({ role, sub, gymId: cfg.gymId, now: time }, cfg.secret).token;
  const headers = {
    Authorization: `Bearer ${token('device')}`,
    'X-Coach-Token': token('coach'),
    'X-Reviewer-Token': token('reviewer', 'gabe'),
  };
  const request = (path = 'families', init: RequestInit = {}) =>
    handle(new Request(`https://families.example.invalid/admin-api/${path}`, { ...init, headers: { ...headers, ...init.headers } }));

  return { request, fetchImpl, requestedUrls, token };
}

const defaultFilters: FamiliesFilters = {
  query: '',
  day: '',
  classId: '',
  status: '',
  view: 'all',
  includeTrials: false,
};

describe('Families directory domain & grouping', () => {
  it('groups siblings via shared guardian links (including inverse links) and deduplicates shared memberships', () => {
    const report = buildFamiliesDirectory(syntheticInput());
    expect(report.totals).toEqual({
      families: 3,
      multiChildFamilies: 1,
      students: 4,
      guardians: 3,
      familiesWithIssues: 3,
      activeMonthlyTotalCents: 49500, // $320 (counted once!) + $175
    });

    const tanaka = report.families.find((f) => f.label === 'Tanaka family');
    expect(tanaka).toBeDefined();
    expect(tanaka!.students.map((s) => s.studentName)).toEqual(['Koa Tanaka', 'Lani Tanaka']);
    expect(tanaka!.guardians.map((g) => g.name)).toEqual(['Kenji Tanaka', 'Mina Tanaka']);
    expect(tanaka!.memberships).toHaveLength(1);
    expect(tanaka!.memberships[0]).toMatchObject({
      name: 'Family 2-Child Plan',
      monthlyRate: 320,
      active: true,
      coveredStudentIds: [id('stuLani'), id('stuKoa')],
    });
  });

  it('uses roster-compatible startedOn (earlier of legacy student start date and enrollments) and allowlists portrait URLs', () => {
    const report = buildFamiliesDirectory(syntheticInput());
    const tanaka = report.families.find((f) => f.label === 'Tanaka family')!;
    const lani = tanaka.students.find((s) => s.studentName === 'Lani Tanaka')!;
    const koa = tanaka.students.find((s) => s.studentName === 'Koa Tanaka')!;

    expect(lani.startedOn).toBe('2024-08-15'); // earlier STU.firstDayLegacy beats 2025-01-10 enrollment
    expect(lani.photo).toBe('https://v5.airtableusercontent.com/sample/lani.jpg');
    expect(lani.rank).toBe('Gray Belt, 1 White Stripe');
    expect(lani.age).toBe(9);
    expect(lani.classes.map((c) => c.name)).toEqual(['Mon 4:00 PM Samurai Squad']); // #14 CREDIT excluded

    expect(koa.startedOn).toBe('2026-11-25');
    expect(koa.photo).toBeNull(); // non-Airtable host rejected
  });

  it('never merges two distinct families by phone alone, flags duplicate phones without exposing digits, and flags missing info', () => {
    const report = buildFamiliesDirectory(syntheticInput());
    const tanaka = report.families.find((f) => f.label === 'Tanaka family')!;
    const sato = report.families.find((f) => f.label === 'Sato family')!;
    const solo = report.families.find((f) => f.label === 'Solo family')!;

    expect(tanaka.flags).toMatchObject({ noGuardian: false, missingPhone: false, missingEmail: false, duplicatePhoneFamilies: 1 });
    expect(sato.flags).toMatchObject({ noGuardian: false, missingPhone: false, missingEmail: true, duplicatePhoneFamilies: 1 });
    expect(solo.flags).toMatchObject({ noGuardian: true, missingPhone: false, missingEmail: false, duplicatePhoneFamilies: 0 });
    expect(familyIssues(sato.flags)).toEqual(['Guardian missing email', 'Phone shared with 1 other family']);
    expect(JSON.stringify(report.families.map((f) => f.flags))).not.toContain('555');
  });

  it('filters by quick view, search (name/phone/belt/class), day/class/status, and includeTrials while keeping siblings together', () => {
    const report = buildFamiliesDirectory({ ...syntheticInput(), includeTrials: true });
    expect(report.families).toHaveLength(4);
    expect(collectFamilyClassOptions(report.families).length).toBe(2);

    expect(filterFamilies(report.families, { ...defaultFilters, includeTrials: true, view: 'multi-child' }).map((f) => f.label)).toEqual(['Tanaka family']);
    expect(filterFamilies(report.families, { ...defaultFilters, includeTrials: true, query: '5550102' }).map((f) => f.label)).toEqual(['Tanaka family']);
    expect(filterFamilies(report.families, { ...defaultFilters, includeTrials: true, query: 'gray belt' }).map((f) => f.label)).toEqual(['Tanaka family']);
    expect(filterFamilies(report.families, { ...defaultFilters, includeTrials: true, status: 'Switching soon' }).map((f) => f.label)).toEqual(['Sato family']);
    expect(filterFamilies(report.families, { ...defaultFilters, includeTrials: true, day: 'Monday' }).find((f) => f.label === 'Tanaka family')?.students).toHaveLength(2);
    expect(filterFamilies(report.families, { ...defaultFilters, includeTrials: false }).map((f) => f.label)).not.toContain('TrialParent family');
  });
});

describe('Families directory: Reducing Soon and paused enrollments (pre-merge review fix)', () => {
  // Synthetic one-child households whose ONLY current enrollment is the status under test.
  function withSoleEnrollments(rows: { tag: string; status: string; lastDay?: string }[]) {
    const input = syntheticInput();
    for (const { tag, status, lastDay } of rows) {
      input.students.push({
        id: id(`stu${tag}`),
        fields: { [SF.name]: `Sample ${tag} Kid`, [SF.first]: 'Sample', [SF.last]: `${tag}house`, [SF.age]: 9, [GUARDIAN_LINKS[0]]: [id(`grd${tag}`)], [GUARDIAN_FIELDS[0].relationship]: 'Parent' },
      } as never);
      input.guardians.push({
        id: id(`grd${tag}`),
        fields: { [NEW_GUARDIAN.first]: 'Pat', [NEW_GUARDIAN.last]: `${tag}house`, [NEW_GUARDIAN.phone]: '', [NEW_GUARDIAN.email]: `${tag.toLowerCase()}@example.invalid` },
      } as never);
      input.enrollments.push({
        id: id(`enr${tag}`),
        fields: { fldDemoTYEQJkdOCx: [id(`stu${tag}`)], [ENR.classLink]: [id('clsMon')], [ENR.status]: status, [ENR.firstDay]: '2025-02-01', ...(lastDay ? { [ENR.lastDay]: lastDay } : {}) },
      } as never);
    }
    return input;
  }
  const families = () => buildFamiliesDirectory(withSoleEnrollments([
    { tag: 'Reduce', status: 'Enrolled! - Reducing Soon (reducing classes, staying a member)' },
    { tag: 'Reduc2', status: 'Enrolled! - Reducing Soon' },
    { tag: 'Held', status: 'Enrolled! - Paused' },
    { tag: 'Summer', status: 'Enrolled! - Paused for Summer' },
    { tag: 'Releas', status: 'Paused - Spot Not Held' },
    { tag: 'LowAtt', status: 'Enrolled! - Low/No Attendance (Spot Not Held)' },
    { tag: 'Ended', status: 'Enrolled! - Paused', lastDay: '2026-11-01' },
    { tag: 'Prev', status: 'Previously Enrolled' },
  ]));
  const statusOf = (report: ReturnType<typeof families>, tag: string) =>
    report.families.find((f) => f.label === `${tag}house family`)?.students[0]?.classes.map((c) => c.contactStatus);

  it('keeps a student whose only current enrollment is Reducing Soon, and their household, with a Reducing soon status', () => {
    const report = families();
    expect(statusOf(report, 'Reduce')).toEqual(['Reducing soon']);
    expect(statusOf(report, 'Reduc2')).toEqual(['Reducing soon']);
    expect(filterFamilies(report.families, { ...defaultFilters, status: 'Reducing soon' }).map((f) => f.label).sort())
      .toEqual(['Reduc2house family', 'Reducehouse family']);
    expect(filterFamilies(report.families, { ...defaultFilters, status: 'Reducing soon' }).flatMap((f) => f.students.map((s) => s.studentName)))
      .not.toContain('Lani Tanaka');
  });

  // Current behavior (paused inclusion undecided, pending DSB/Gabe): every pause is omitted, spot held or released.
  it('documents current behavior: students whose only enrollment is a pause (held or released), ended, or Previously Enrolled are not listed', () => {
    const report = families();
    for (const tag of ['Held', 'Summer', 'Releas', 'LowAtt', 'Ended', 'Prev']) {
      expect(report.families.find((f) => f.label === `${tag}house family`), tag).toBeUndefined();
    }
    const names = report.families.flatMap((f) => f.students.map((s) => s.studentName));
    for (const tag of ['Held', 'Summer']) expect(names, tag).not.toContain(`Sample ${tag} Kid`);
    // The earlier statuses are unchanged.
    expect(statusOf(report, 'Sato')).toBeUndefined();
    expect(report.families.find((f) => f.label === 'Sato family')?.students[0].classes.map((c) => c.contactStatus)).toEqual(['Switching soon']);
  });

  it('a Reducing Soon sibling keeps the household together with an Active sibling', () => {
    const input = syntheticInput();
    input.enrollments = input.enrollments.map((e) => e.id === id('enrKoa1')
      ? { ...e, fields: { ...e.fields, [ENR.status]: 'Enrolled! - Reducing Soon (reducing classes, staying a member)' } } : e);
    const tanaka = buildFamiliesDirectory(input).families.find((f) => f.label === 'Tanaka family')!;
    expect(tanaka.students.map((s) => [s.studentName, s.classes.map((c) => c.contactStatus)])).toEqual([
      ['Koa Tanaka', ['Reducing soon']], ['Lani Tanaka', ['Active']],
    ]);
  });
});

describe('Families directory HTTP handler, feature flag & safety', () => {
  it('enforces MIMA_ADMIN_FAMILIES: TEST on by default, LIVE off by default, explicit overrides and MIMA_FLAG_DEFAULTS=0 honored', () => {
    expect(familiesDirectoryEnabled({}, 'test')).toBe(true);
    expect(familiesDirectoryEnabled({}, 'production')).toBe(false);
    expect(familiesDirectoryEnabled({}, '')).toBe(false);
    expect(familiesDirectoryEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(familiesDirectoryEnabled({ MIMA_ADMIN_FAMILIES: '0' }, 'test')).toBe(false);
    expect(familiesDirectoryEnabled({ MIMA_ADMIN_FAMILIES: 'false' }, 'test')).toBe(false);
    expect(familiesDirectoryEnabled({ MIMA_ADMIN_FAMILIES: '1' }, 'production')).toBe(true);
    expect(familiesDirectoryEnabled({ MIMA_ADMIN_FAMILIES: 'true' }, 'production')).toBe(true);
  });

  it('serves GET-only with no-store, status reads zero Airtable data, and disabled flag returns 404 before any read', async () => {
    const { request, fetchImpl } = setupHandler();
    const statusRes = await request('families/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.headers.get('cache-control')).toBe('no-store');
    expect(await statusRes.json()).toEqual({ enabled: true });
    expect(fetchImpl).not.toHaveBeenCalled();

    const dataRes = await request('families');
    expect(dataRes.status).toBe(200);
    expect(dataRes.headers.get('cache-control')).toBe('no-store');
    const body = await dataRes.json();
    expect(body.families).toHaveLength(3);
    expect(body.staff.every((entry: object) => Object.keys(entry).sort().join(',') === 'id,name,role')).toBe(true);
    expect(JSON.stringify(body)).not.toContain(pinHash);
    expect(JSON.stringify(body)).not.toContain('famfixture');

    const withTrials = await request('families?includeTrials=1');
    expect((await withTrials.json()).families).toHaveLength(4);

    // Flag off (LIVE profile or explicit 0)
    const liveOff = setupHandler({ AIRTABLE_PROFILE: 'production' });
    expect((await liveOff.request('families')).status).toBe(404);
    expect(await (await liveOff.request('families/status')).json()).toEqual({ enabled: false });
    expect(liveOff.fetchImpl).not.toHaveBeenCalled();

    const explicitOff = setupHandler({ MIMA_ADMIN_FAMILIES: '0' });
    expect((await explicitOff.request('families')).status).toBe(404);
    expect(explicitOff.fetchImpl).not.toHaveBeenCalled();
  });

  it('degrades gracefully when Billing_Memberships returns 403/404', async () => {
    const { request } = setupHandler({}, 403);
    const res = await request('families');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.membershipsAvailable).toBe(false);
    expect(body.totals.activeMonthlyTotalCents).toBeNull();
    expect(body.families).toHaveLength(3);
  });

  it('rejects non-GET methods, invalid queries, non-admin coaches, and missing sessions', async () => {
    const { request, token, fetchImpl } = setupHandler();
    expect((await request('families', { method: 'POST' })).status).toBe(405);
    expect((await request('families', { method: 'DELETE' })).status).toBe(405);
    expect((await request('families?includeTrials=2')).status).toBe(400);
    expect((await request('families?foo=1')).status).toBe(400);
    expect((await request('families/status?includeTrials=1')).status).toBe(400);
    expect((await request('families', { headers: { Authorization: '' } })).status).toBe(401);
    expect((await request('families', { headers: { 'X-Coach-Token': '' } })).status).toBe(403);
    expect((await request('families', { headers: { 'X-Reviewer-Token': '' } })).status).toBe(403);
    expect((await request('families', { headers: { 'X-Reviewer-Token': token('reviewer', 'coach') } })).status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('static guardrail: familiesDirectory never imports or calls SMS, email, payment, or Airtable write helpers', () => {
    const src = readFileSync('netlify/admin/familiesDirectory.ts', 'utf8');
    expect(src).not.toMatch(/sendSms|quo|twilio|sendEmail|charge|patchEnrollment|hideAttendance|attendance_code/i);
  });
});
