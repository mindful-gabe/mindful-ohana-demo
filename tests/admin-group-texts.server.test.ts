/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import {
  buildClassOptions,
  buildStaffContactsFromCoaches,
  createGroupTextsHandler,
  createMemoryGroupTextsStore,
  groupTextsApproveEnabled,
  groupTextsEnabled,
  maskPhone,
} from '../netlify/admin/groupTexts';
import { createAdminAirtable } from '../netlify/functions/admin-app';
import { PLACEHOLDER_STUDENT_ID } from '../src/domain/placeholder';
import { ENROLL_STATUS } from '../src/shared/enrollmentRules.mjs';
import type { StaffContact } from '../src/shared/contactList';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, F, GUARDIAN_LINKS, NEW_GUARDIAN, SF } from '../server/mapping.mjs';
import groupTextsSource from '../netlify/admin/groupTexts.ts?raw';
import groupTextsListsSource from '../netlify/admin/groupTextsLists.ts?raw';
import groupTextsUiSource from '../src/admin/GroupTexts.tsx?raw';
import groupTextsApiSource from '../src/admin/groupTextsApi.ts?raw';
import useGroupTextsSource from '../src/admin/useGroupTexts.ts?raw';
import groupTextsTypesSource from '../src/admin/groupTextsTypes.ts?raw';

// Entirely synthetic fixtures: fictional NANP 202-555-01xx numbers, example.invalid emails, "Example ..." names.
const NOW = Date.parse('2026-11-23T22:00:00Z'); // 2026-11-23 HST
const STUDENT_LINK = 'fldDemoTYEQJkdOCx';
const OPT_OUT_FIELD = 'fldDemoeHDQINmakH';
const id = (ch: string) => `rec${ch.repeat(14)}`;

const CLASS_WED = id('w');
const CLASS_THU = id('t');
const CLASS_MON = id('m');
const CLASS_INACTIVE = id('x');
const CLASS_CREDIT = id('z');

type Row = { id: string; fields: Record<string, unknown> };

function thanksgivingFixture() {
  const classes: Row[] = [
    { id: CLASS_MON, fields: { [CLS.name]: 'ID_01 - Mon 3:10pm - Example Minis', [CLS.day]: 'Monday', [CLS.active]: 'Active: Current' } },
    { id: CLASS_WED, fields: { [CLS.name]: 'ID_07 - Wed 4:00pm - Example Big Kids', [CLS.day]: 'Wednesday', [CLS.active]: 'Active: Current' } },
    { id: CLASS_THU, fields: { [CLS.name]: 'ID_10 - Thu 4:00pm - Example Big Kids', [CLS.day]: 'Thursday', [CLS.active]: 'Active: Current' } },
    { id: CLASS_INACTIVE, fields: { [CLS.name]: 'ID_12 - Fri 5:00pm - Example Retired', [CLS.day]: 'Friday', [CLS.active]: 'Inactive' } },
    { id: CLASS_CREDIT, fields: { [CLS.name]: 'ID_14 - Credit Only', [CLS.day]: 'Wednesday', [CLS.active]: 'Active: Current' } },
  ];

  const students: Row[] = [
    { id: id('1'), fields: { [SF.name]: 'Example Sibling One', [GUARDIAN_LINKS[0]]: [id('a')] } },
    { id: id('2'), fields: { [SF.name]: 'Example Sibling Two', [GUARDIAN_LINKS[0]]: [id('b')] } },
    { id: id('3'), fields: { [SF.name]: 'Example Trial', [GUARDIAN_LINKS[0]]: [id('c')] } },
    { id: id('4'), fields: { [SF.name]: 'Example Makeup', [GUARDIAN_LINKS[0]]: [id('d')] } },
    { id: id('5'), fields: { [SF.name]: 'Example Dropin', [GUARDIAN_LINKS[0]]: [id('e')] } },
    { id: id('6'), fields: { [SF.name]: 'Example Monday', [GUARDIAN_LINKS[0]]: [id('f')] } },
    { id: PLACEHOLDER_STUDENT_ID, fields: { [SF.name]: 'Placeholder', [GUARDIAN_LINKS[0]]: [id('p')] } },
  ];

  const guardians: Row[] = [
    { id: id('a'), fields: { [NEW_GUARDIAN.first]: 'Example', [NEW_GUARDIAN.last]: 'Guardian One', [NEW_GUARDIAN.phone]: '(202) 555-0101', [NEW_GUARDIAN.email]: 'one@example.invalid' } },
    { id: id('b'), fields: { [NEW_GUARDIAN.first]: 'Example', [NEW_GUARDIAN.last]: 'Guardian Two', [NEW_GUARDIAN.phone]: '+1 202 555 0101' } },
    { id: id('c'), fields: { [NEW_GUARDIAN.first]: 'Example', [NEW_GUARDIAN.last]: 'Trial Guardian', [NEW_GUARDIAN.phone]: '2025550103' } },
    { id: id('d'), fields: { [NEW_GUARDIAN.first]: 'Example', [NEW_GUARDIAN.last]: 'Makeup Guardian', [NEW_GUARDIAN.phone]: '2025550104' } },
    { id: id('e'), fields: { [NEW_GUARDIAN.first]: 'Example', [NEW_GUARDIAN.last]: 'Dropin Guardian', [NEW_GUARDIAN.phone]: '2025550105' } },
    { id: id('f'), fields: { [NEW_GUARDIAN.first]: 'Example', [NEW_GUARDIAN.last]: 'Outside Guardian', [NEW_GUARDIAN.phone]: '2025550106' } },
    { id: id('p'), fields: { [NEW_GUARDIAN.first]: 'Example', [NEW_GUARDIAN.last]: 'Placeholder Guardian', [NEW_GUARDIAN.phone]: '2025550107' } },
  ];

  const enrollments: Row[] = [
    { id: id('A'), fields: { [STUDENT_LINK]: [id('1')], [ENR.classLink]: [CLASS_WED], [ENR.status]: 'Enrolled!' } },
    { id: id('B'), fields: { [STUDENT_LINK]: [id('2')], [ENR.classLink]: [CLASS_THU], [ENR.status]: ENROLL_STATUS.cancelling } },
    { id: id('C'), fields: { [STUDENT_LINK]: [id('3')], [ENR.classLink]: [CLASS_WED], [ENR.status]: 'Onboarding/Trial' } },
    { id: id('D'), fields: { [STUDENT_LINK]: [id('6')], [ENR.classLink]: [CLASS_MON], [ENR.status]: 'Enrolled!' } },
  ];

  const attendances: Row[] = [
    { id: id('E'), fields: { [F.student]: [id('3')], [F.classLink]: [CLASS_WED], [F.date]: '2026-11-25', [F.detail]: 'Trial' } },
    { id: id('F'), fields: { [F.student]: [id('4')], [F.classLink]: [CLASS_WED], [F.date]: '2026-11-25', [F.detail]: 'Make Up' } },
    { id: id('G'), fields: { [F.student]: [id('5')], [F.classLink]: [CLASS_WED], [F.date]: '2026-11-25', [F.detail]: 'Drop In' } },
    { id: id('H'), fields: { [F.student]: [id('6')], [F.classLink]: [CLASS_WED], [F.date]: '2026-12-02', [F.detail]: 'Trial' } },
    { id: id('I'), fields: { [F.student]: [id('6')], [F.classLink]: [CLASS_WED], [F.date]: '2026-11-25', [F.detail]: 'Regular' } },
    { id: id('J'), fields: { [F.student]: [id('6')], [F.classLink]: [CLASS_WED], [F.date]: '2026-11-25', [F.detail]: 'Coach' } },
    { id: id('K'), fields: { [F.student]: [id('6')], [F.classLink]: [CLASS_WED], [F.date]: '2026-11-25', [F.detail]: 'Recently Withdrawn (Switched/Cancelled)' } },
  ];

  const staff: StaffContact[] = [
    { id: 'staff-gabe', name: 'Example Gabe Copy', phone: '2025550171', role: 'gabe', active: true },
    { id: 'staff-coach', name: 'Example Coach Copy', phone: '2025550111', role: 'coach', active: true },
    { id: 'staff-office', name: 'Example Office Copy', phone: '2025550112', role: 'staff', active: true },
    { id: 'staff-inactive', name: 'Example Inactive', phone: '2025550113', role: 'coach', active: false },
  ];

  return { classes, students, guardians, enrollments, attendances, staff };
}

const RENEE_PIN = '7391';
const GABE_PIN = '8462';
const OTHER_PIN = '5927';
const baseEnv: NodeJS.ProcessEnv = {
  MIMA_ADMIN_APP: '1',
  AIRTABLE_PROFILE: 'test',
  SESSION_SECRET: 'fixture'.repeat(8),
  AIRTABLE_PAT: 'patFAKEfixture.fake',
  MIMA_STUDIO_PIN_HASH: hashPin(OTHER_PIN),
  MIMA_COACH_PIN_HASH: hashPin(OTHER_PIN),
  MIMA_REVIEWERS: 'gabe:Head Coach:Example Gabe,renee:Office:Example Renee,other:Coach:Example Other,office:Office:Sample',
  MIMA_ADMIN_PEOPLE: 'gabe,renee',
  MIMA_REVIEWER_GABE_PIN_HASH: hashPin(GABE_PIN),
  MIMA_REVIEWER_RENEE_PIN_HASH: hashPin(RENEE_PIN),
  MIMA_REVIEWER_OTHER_PIN_HASH: hashPin(OTHER_PIN),
  MIMA_REVIEWER_OFFICE_PIN_HASH: hashPin(OTHER_PIN),
};

function setup({
  overrides = {},
  at = NOW,
  withStaff,
  actor = 'renee',
  mutate,
}: {
  overrides?: NodeJS.ProcessEnv;
  at?: number;
  withStaff?: boolean | null;
  actor?: string;
  mutate?: (f: ReturnType<typeof thanksgivingFixture>) => void;
} = {}) {
  const settings = { ...baseEnv, ...overrides };
  const cfg = loadSecureConfig(settings);
  const fixture = thanksgivingFixture();
  mutate?.(fixture);
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
    expect(options?.method).toBe('GET');
    const table = new URL(String(url)).pathname.split('/').pop();
    const records = table === 'tblDemoSCRuFZWgTH' ? fixture.classes
      : table === 'tblDemouxUHCNlnbX' ? fixture.enrollments
      : table === 'tblDemoYbCKcAQWGf' ? fixture.students
      : table === 'tblDemoYzEzPfdHry' ? fixture.guardians
      : table === cfg.table ? fixture.attendances
      : [];
    return Response.json({ records });
  });
  const client = createAdminAirtable(cfg, fetchImpl, (run) => run());
  const store = memoryStore();
  const listsStore = createMemoryGroupTextsStore();
  const readStaffOpt = withStaff === true
    ? { readStaff: async () => fixture.staff }
    : withStaff === null
    ? { readStaff: async () => null }
    : {};
  const handle = createGroupTextsHandler({
    env: settings,
    store,
    listsStore,
    client,
    fetchImpl,
    now: () => at,
    ...readStaffOpt,
  });
  const token = (role: string, sub?: string, time = at) => signSession({ role, sub, gymId: cfg.gymId, now: time }, cfg.secret).token;
  const headers = {
    Authorization: `Bearer ${token('device')}`,
    'X-Coach-Token': token('coach'),
    'X-Reviewer-Token': token('reviewer', actor),
    'X-Mima-Device': 'example-device-123456',
  };
  const request = (path: string, init: RequestInit = {}) => handle(new Request(
    `https://group-texts.example.test/admin-api/${path}`,
    { ...init, headers: { ...headers, ...init.headers } },
  ));
  const postJson = (path: string, body: unknown, extraHeaders: Record<string, string> = {}) => request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body),
  });
  return { cfg, fixture, client, store, listsStore, fetchImpl, request, postJson, token };
}

describe('Group texts feature flags and access policy', () => {
  it('follows MIMA_ADMIN_BIRTHDAYS flag precedence for both preview and approve flags (TEST on, LIVE off)', () => {
    expect(groupTextsEnabled({}, 'test')).toBe(true);
    for (const profile of ['production', '', 'unknown']) expect(groupTextsEnabled({}, profile)).toBe(false);
    for (const val of ['0', 'off', 'false', ' OFF ']) expect(groupTextsEnabled({ MIMA_CONTACT_LIST: val }, 'test')).toBe(false);
    for (const val of ['1', 'on', 'true']) expect(groupTextsEnabled({ MIMA_CONTACT_LIST: val, MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(true);
    expect(groupTextsEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);

    // MIMA_GROUP_TEXTS_APPROVE: TEST default on, production default off, requires preview flag on
    expect(groupTextsApproveEnabled({}, 'test', true)).toBe(true);
    expect(groupTextsApproveEnabled({}, 'test', false)).toBe(false);
    expect(groupTextsApproveEnabled({}, 'production', true)).toBe(false);
    expect(groupTextsApproveEnabled({ MIMA_GROUP_TEXTS_APPROVE: '0' }, 'test', true)).toBe(false);
    expect(groupTextsApproveEnabled({ MIMA_GROUP_TEXTS_APPROVE: '1' }, 'production', true)).toBe(true);
    expect(groupTextsApproveEnabled({ MIMA_GROUP_TEXTS_APPROVE: '1' }, 'production', false)).toBe(false);
    expect(groupTextsApproveEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test', true)).toBe(false);
  });

  it('returns 404 before auth or any read when flags are off, and status reads zero Airtable records', async () => {
    const on = setup();
    const statusRes = await on.request('group-texts/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.headers.get('cache-control')).toBe('no-store');
    expect(await statusRes.json()).toEqual({ enabled: true, approveEnabled: true });
    expect(on.fetchImpl).not.toHaveBeenCalled();

    // Preview off -> all data & approve routes 404
    for (const overrides of [{ MIMA_CONTACT_LIST: '0' }, { MIMA_FLAG_DEFAULTS: '0' }, { AIRTABLE_PROFILE: 'production' }]) {
      const off = setup({ overrides });
      const optRes = await off.request('group-texts/options', { headers: { Authorization: '' } });
      const prevRes = await off.request(`group-texts/preview?mode=enrollment&weekdays=wed&classIds=${CLASS_WED}`, { headers: { Authorization: '' } });
      const listsRes = await off.request('group-texts/lists', { headers: { Authorization: '' } });
      const saveRes = await off.postJson('group-texts/save', {}, { Authorization: '' });
      const approveRes = await off.postJson('group-texts/approve', {}, { Authorization: '' });
      const dryRunRes = await off.postJson('group-texts/dry-run', {}, { Authorization: '' });
      for (const res of [optRes, prevRes, listsRes, saveRes, approveRes, dryRunRes]) {
        expect(res.status).toBe(404);
        expect(res.headers.get('cache-control')).toBe('no-store');
      }
      expect(await (await off.request('group-texts/status')).json()).toEqual({ enabled: false, approveEnabled: false });
      expect((await off.request('group-texts/status', { headers: { Authorization: '' } })).status).toBe(401);
      expect(off.fetchImpl).not.toHaveBeenCalled();
    }

    // Preview ON, approve OFF -> preview works, approve routes 404 before auth
    const previewOnly = setup({ overrides: { MIMA_CONTACT_LIST: '1', MIMA_GROUP_TEXTS_APPROVE: '0' } });
    expect(await (await previewOnly.request('group-texts/status')).json()).toEqual({ enabled: true, approveEnabled: false });
    expect((await previewOnly.request('group-texts/lists', { headers: { Authorization: '' } })).status).toBe(404);
    expect((await previewOnly.request('group-texts/list/gt-abc1234567', { headers: { Authorization: '' } })).status).toBe(404);
    expect((await previewOnly.postJson('group-texts/save', {}, { Authorization: '' })).status).toBe(404);
    expect((await previewOnly.postJson('group-texts/approve', {}, { Authorization: '' })).status).toBe(404);
    expect((await previewOnly.postJson('group-texts/dry-run', {}, { Authorization: '' })).status).toBe(404);
    expect(previewOnly.fetchImpl).not.toHaveBeenCalled();

    // Parent MIMA_ADMIN_APP=0 gate still applies
    const adminOff = setup({ overrides: { MIMA_ADMIN_APP: '0' } });
    expect((await adminOff.request('group-texts/status')).status).toBe(404);
    expect((await adminOff.request('group-texts/options')).status).toBe(404);
    expect((await adminOff.request('group-texts/lists')).status).toBe(404);
    expect((await adminOff.postJson('group-texts/save', {})).status).toBe(404);
    expect(adminOff.fetchImpl).not.toHaveBeenCalled();
  });

  it('enforces methods, no-store, origin/HTTPS checks, non-admin coach refusal, and strict 400 validation', async () => {
    const { request, postJson, fetchImpl, token, store } = setup();
    const validPreview = `group-texts/preview?mode=enrollment&weekdays=wed&classIds=${CLASS_WED}`;

    for (const path of ['group-texts/status', 'group-texts/options', validPreview, 'group-texts/lists']) {
      for (const method of ['POST', 'PATCH', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
        const res = await request(path, { method });
        expect(res.status).toBe(405);
        expect(res.headers.get('cache-control')).toBe('no-store');
      }
      for (const [headers, expected] of [
        [{ Authorization: '' }, 401],
        [{ Authorization: 'Bearer fake' }, 401],
        [{ 'X-Coach-Token': '' }, 403],
        [{ 'X-Reviewer-Token': '' }, 403],
        [{ 'X-Reviewer-Token': token('reviewer', 'other') }, 403],
        [{ 'X-Reviewer-Token': token('reviewer', 'office') }, 403],
        [{ 'X-Coach-Token': token('coach', 'other') }, 403],
        [{ Origin: 'https://outside.example' }, 403],
        [{ 'Sec-Fetch-Site': 'cross-site' }, 403],
      ] as [Record<string, string>, number][]) {
        const res = await request(path, { headers });
        expect(res.status).toBe(expected);
        expect(res.headers.get('cache-control')).toBe('no-store');
      }
    }

    for (const postPath of ['group-texts/save', 'group-texts/approve', 'group-texts/dry-run']) {
      expect((await request(postPath, { method: 'GET' })).status).toBe(405);
      expect((await postJson(`${postPath}?extra=1`, {})).status).toBe(400);
      expect((await postJson(postPath, {}, { Origin: 'https://outside.example' })).status).toBe(403);
      expect((await postJson(postPath, {}, { 'X-Reviewer-Token': token('reviewer', 'other') })).status).toBe(403);
      // Missing JSON content type -> 400
      expect((await request(postPath, { method: 'POST', body: '{}' })).status).toBe(400);
      // Invalid body -> 400
      expect((await postJson(postPath, { unknownField: true })).status).toBe(400);
    }

    expect((await request('group-texts/status?x=1')).status).toBe(400);
    expect((await request('group-texts/options?x=1')).status).toBe(400);
    expect((await request('group-texts/list/not-valid-id')).status).toBe(400);
    expect((await request('group-texts/unknown')).status).toBe(404);

    // Bad preview queries rejected with 400 before any Airtable read
    const badQueries = [
      'group-texts/preview',
      `group-texts/preview?mode=enrollment&weekdays=wed&classIds=${CLASS_WED}&extra=1`,
      `group-texts/preview?mode=send&weekdays=wed&classIds=${CLASS_WED}`,
      `group-texts/preview?mode=enrollment&weekdays=wed`,
      `group-texts/preview?mode=enrollment&weekdays=wed&classIds=${CLASS_WED}&dates=2026-11-25`,
      `group-texts/preview?mode=enrollment&weekdays=wed&classIds=${CLASS_WED}&bookingKinds=trial`,
      `group-texts/preview?mode=dated&weekdays=wed&classIds=${CLASS_WED}`,
      `group-texts/preview?mode=dated&weekdays=wed&classIds=${CLASS_WED}&dates=2026-11-26`,
      `group-texts/preview?mode=dated&weekdays=wed&classIds=${CLASS_WED}&dates=2026-02-30`,
      `group-texts/preview?mode=enrollment&weekdays=wed&classIds=${CLASS_WED}&includeStaff=maybe`,
      `group-texts/preview?selections=not-json`,
      `group-texts/preview?selections=[]`,
      `group-texts/preview?selections=${encodeURIComponent(JSON.stringify([{ mode: 'enrollment', weekdays: ['wed'], classIds: [CLASS_WED], dates: [], extra: true }]))}`,
    ];
    for (const q of badQueries) {
      const res = await request(q);
      expect(res.status, `expected 400 for ${q}`).toBe(400);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }

    await store.set('coach-pins-v1', { coaches: { renee: { disabled: true } } });
    expect((await request('group-texts/options')).status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('Staff copy source (present and absent) and opt-outs', () => {
  it('reads active staff from coach PIN settings, includes Gabe when MIMA_OWNER_APPROVAL_PHONE is set, and excludes staff without phones', async () => {
    const withGabePhone = setup({ overrides: { MIMA_OWNER_APPROVAL_PHONE: '(202) 555-0199' } });
    // Disable "office" in Blobs store so disabled coaches never appear
    await withGabePhone.store.set('coach-pins-v1', { coaches: { office: { disabled: true } } });

    const optRes = await withGabePhone.request('group-texts/options');
    expect(optRes.status).toBe(200);
    const optBody = await optRes.json();
    expect(optBody.staffCopyAvailable).toBe(true);
    expect(optBody.staffMissingPhone.map((s: { name: string; note: string }) => [s.name, s.note])).toEqual([
      ['Example Renee', 'No phone on file'],
      ['Example Other', 'No phone on file'],
    ]);
    expect(optBody.optOutFieldConfigured).toBe(false);
    expect(JSON.stringify(optBody)).not.toMatch(/202[-.\s)]*555/);

    const prevRes = await withGabePhone.request(`group-texts/preview?mode=enrollment&weekdays=wed&classIds=${CLASS_WED}&includeStaff=1`);
    expect(prevRes.status).toBe(200);
    const prevBody = await prevRes.json();
    expect(JSON.stringify(prevBody)).not.toMatch(/202[-.\s)]*555/);
    // Gabe has phone -> included in staffCopy.recipients (masked); Renee + Other have no phone -> missingPhone + excluded
    expect(prevBody.staffCopy.available).toBe(true);
    expect(prevBody.staffCopy.included).toBe(true);
    expect(prevBody.staffCopy.recipients).toHaveLength(1);
    expect(prevBody.staffCopy.recipients[0]).toMatchObject({ guardianName: 'Example Gabe', maskedPhone: '***-0199', staffCopy: true });
    expect(prevBody.staffCopy.missingPhone.map((s: { name: string }) => s.name).sort()).toEqual(['Example Other', 'Example Renee']);
    expect(prevBody.counts.staff).toBe(1);
    expect(prevBody.exclusions.filter((e: { code: string }) => e.code === 'no-phone').map((e: { name: string }) => e.name).sort()).toEqual([
      'Example Other', 'Example Renee',
    ]);
  });

  it('always includes Gabe when MIMA_OWNER_APPROVAL_PHONE is set even if Gabe is not in the coach list', () => {
    const staff = buildStaffContactsFromCoaches(
      [{ key: 'renee', title: 'Office', first: 'Example Renee' }],
      '+12025550199',
    );
    expect(staff).toEqual([
      { id: 'staff:renee', name: 'Example Renee', phone: null, role: 'staff', active: true },
      { id: 'staff:gabe', name: 'Gabe', phone: '+12025550199', role: 'gabe', active: true },
    ]);
  });

  it('handles staff copy absent (readStaff returns null) and staff with no phones on file cleanly', async () => {
    const absent = setup({ withStaff: null });
    const optAbsent = await (await absent.request('group-texts/options')).json();
    expect(optAbsent.staffCopyAvailable).toBe(false);
    expect(optAbsent.staffCopyNote).toBe('Staff copy: not available yet');
    expect(optAbsent.classes.map((c: { id: string; weekday: string }) => [c.id, c.weekday])).toEqual([
      [CLASS_MON, 'mon'],
      [CLASS_WED, 'wed'],
      [CLASS_THU, 'thu'],
    ]);
    expect(optAbsent.classes.some((c: { id: string }) => c.id === CLASS_INACTIVE || c.id === CLASS_CREDIT)).toBe(false);

    // Default coach list with NO MIMA_OWNER_APPROVAL_PHONE: staff names shown with "No phone on file" and 0 staff texts
    const noPhones = setup();
    const optNoPhones = await (await noPhones.request('group-texts/options')).json();
    expect(optNoPhones.staffCopyAvailable).toBe(true);
    expect(optNoPhones.staffMissingPhone).toHaveLength(4);
    expect(optNoPhones.staffCopyNote).toContain('No staff phone numbers on file');
    const prevNoPhones = await (await noPhones.request(`group-texts/preview?mode=enrollment&weekdays=wed&classIds=${CLASS_WED}&includeStaff=1`)).json();
    expect(prevNoPhones.staffCopy.recipients).toEqual([]);
    expect(prevNoPhones.staffCopy.missingPhone).toHaveLength(4);
    expect(prevNoPhones.counts.staff).toBe(0);
  });

  it('runs the Thanksgiving union (Wed+Thu enrolled + Wed Nov 25 trials/makeups/drop-ins + staff) and masks all phones', async () => {
    const { request } = setup({ withStaff: true });
    const selections = [
      { mode: 'enrollment', weekdays: ['wed', 'thu'], classIds: [CLASS_WED, CLASS_THU], dates: [] },
      { mode: 'dated', weekdays: ['wed'], classIds: [CLASS_WED], dates: ['2026-11-25'], bookingKinds: ['trial', 'makeup', 'drop-in'] },
    ];
    const res = await request(`group-texts/preview?selections=${encodeURIComponent(JSON.stringify(selections))}&includeStaff=1`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    const rawJson = JSON.stringify(body);

    expect(rawJson).not.toMatch(/202[-.\s)]*555/);
    expect(rawJson).not.toMatch(/\+1\d{10}/);
    expect(maskPhone('+12025550101')).toBe('***-0101');

    expect(body.previewOnly).toBe(true);
    expect(body.counts).toMatchObject({
      families: 4,
      staff: 3,
      totalTexts: 7,
      excluded: 2,
      summary: '4 families + 3 staff = 7 texts',
    });
    expect(body.recipients.map((r: { maskedPhone: string }) => r.maskedPhone)).toEqual([
      '***-0101', '***-0103', '***-0104', '***-0105',
    ]);
    expect(body.staffCopy.recipients.map((s: { maskedPhone: string }) => s.maskedPhone)).toEqual([
      '***-0111', '***-0112', '***-0171',
    ]);
    expect(body.exclusions.map((e: { code: string }) => e.code).sort()).toEqual(['duplicate', 'not-enrolled']);
  });

  it('wires MIMA_CONTACT_SHARE_OPTOUT_FIELD for real opt-out exclusions and defaults to no field when unset', async () => {
    // Unset: Guardians fetch never requests an opt-out field and opted-out flag is not applied
    const unset = setup({ withStaff: null });
    await unset.request(`group-texts/preview?mode=enrollment&weekdays=wed&classIds=${CLASS_WED}`);
    const guardianCallUnset = unset.fetchImpl.mock.calls.find(([u]) => String(u).includes('tblDemoYzEzPfdHry'));
    expect(String(guardianCallUnset?.[0])).not.toContain(OPT_OUT_FIELD);

    // Configured: excludes opted-out guardian AND any sibling sharing the same phone
    const configured = setup({
      withStaff: null,
      overrides: { MIMA_CONTACT_SHARE_OPTOUT_FIELD: OPT_OUT_FIELD },
      mutate: (f) => {
        f.enrollments.push({ id: id('P'), fields: { [STUDENT_LINK]: [PLACEHOLDER_STUDENT_ID], [ENR.classLink]: [CLASS_WED], [ENR.status]: 'Enrolled!' } });
        f.guardians = f.guardians.map((g) => {
          if (g.id === id('c')) return { ...g, fields: { ...g.fields, [NEW_GUARDIAN.phone]: 'trial@example.invalid' } };
          if (g.id === id('d')) return { ...g, fields: { ...g.fields, [NEW_GUARDIAN.phone]: 'not-a-phone' } };
          if (g.id === id('e')) return { ...g, fields: { ...g.fields, [OPT_OUT_FIELD]: true } };
          return g;
        });
      },
    });
    expect((await (await configured.request('group-texts/options')).json()).optOutFieldConfigured).toBe(true);

    const selections = [
      { mode: 'enrollment', weekdays: ['wed', 'thu'], classIds: [CLASS_WED, CLASS_THU], dates: [] },
      { mode: 'dated', weekdays: ['wed'], classIds: [CLASS_WED], dates: ['2026-11-25'], bookingKinds: ['trial', 'makeup', 'drop-in'] },
    ];
    const res = await configured.request(`group-texts/preview?selections=${encodeURIComponent(JSON.stringify(selections))}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toMatch(/202[-.\s)]*555/);
    expect(body.counts.byReason).toMatchObject({
      placeholder: 1,
      'no-phone': 1,
      'bad-phone': 1,
      duplicate: 1,
      'opted-out': 1,
      'not-enrolled': 1,
    });
    expect(body.corrections).toEqual([
      { contactId: id('c'), name: 'Example Trial Guardian', suggestedEmail: 'trial@example.invalid', emailMoved: true },
    ]);
    expect(body.counts.summary).toBe('1 family + 0 staff = 1 text');

    // Invalid opt-out field ID is safely ignored
    const badField = setup({ withStaff: null, overrides: { MIMA_CONTACT_SHARE_OPTOUT_FIELD: 'not_a_field_id' } });
    expect((await (await badField.request('group-texts/options')).json()).optOutFieldConfigured).toBe(false);
  });
});

describe('Saved lists, fresh-PIN approval, live rebuild detection, and DRY RUN', () => {
  const thanksgivingSelections = [
    { mode: 'enrollment', weekdays: ['wed', 'thu'], classIds: [CLASS_WED, CLASS_THU], dates: [] },
    { mode: 'dated', weekdays: ['wed'], classIds: [CLASS_WED], dates: ['2026-11-25'], bookingKinds: ['trial', 'makeup', 'drop-in'] },
  ];
  const validTemplate = 'Aloha {guardian}! Classes are ON Wednesday, Nov 25 and OFF Thursday, Nov 26.';

  it('completes save -> list -> approve (PIN + count) -> dry-run happy path with zero full phones stored or returned', async () => {
    const env = setup({ withStaff: true, actor: 'renee' });

    // 1. Save draft first, then mark previewed via save with listId
    const draftRes = await env.postJson('group-texts/save', {
      selections: thanksgivingSelections,
      includeStaff: true,
      template: validTemplate,
      referencedDates: ['2026-11-25'],
      title: 'Thanksgiving notice',
      asDraft: true,
    });
    expect(draftRes.status).toBe(201);
    expect(draftRes.headers.get('cache-control')).toBe('no-store');
    const draftBody = await draftRes.json();
    expect(draftBody.list.state).toBe('draft');
    expect(draftBody.list.title).toBe('Thanksgiving notice');
    expect(draftBody.list.counts.totalTexts).toBe(7);

    // Cannot approve a draft before previewing
    const approveDraft = await env.postJson('group-texts/approve', {
      listId: draftBody.list.id,
      pin: RENEE_PIN,
      confirmCount: 7,
    });
    expect(approveDraft.status).toBe(409);
    expect((await approveDraft.json()).error).toBe('preview_required');

    // Mark previewed
    const prevSaveRes = await env.postJson('group-texts/save', {
      listId: draftBody.list.id,
      selections: thanksgivingSelections,
      includeStaff: true,
      template: validTemplate,
      referencedDates: ['2026-11-25'],
      title: 'Thanksgiving notice',
      asDraft: false,
    });
    expect(prevSaveRes.status).toBe(200);
    const saved = (await prevSaveRes.json()).list;
    expect(saved.state).toBe('previewed');

    // Cannot run dry run before approval
    const prematureDry = await env.postJson('group-texts/dry-run', { listId: saved.id });
    expect(prematureDry.status).toBe(409);
    expect((await prematureDry.json()).error).toBe('not_approved');

    // 2. Approve with Renee's fresh personal PIN + exact count (7)
    const approveRes = await env.postJson('group-texts/approve', {
      listId: saved.id,
      pin: RENEE_PIN,
      confirmCount: 7,
    });
    expect(approveRes.status).toBe(200);
    expect(approveRes.headers.get('cache-control')).toBe('no-store');
    const approved = (await approveRes.json()).list;
    expect(approved.state).toBe('approved');
    expect(approved.approval).toMatchObject({
      role: 'renee',
      byKey: 'renee',
      byFirst: 'Example Renee',
      confirmedCount: 7,
    });

    // 3. Dry run -> produces per-recipient log (queued -> "dry run: would send") with masked phones & rendered text
    const dryRes = await env.postJson('group-texts/dry-run', { listId: saved.id });
    expect(dryRes.status).toBe(200);
    expect(dryRes.headers.get('cache-control')).toBe('no-store');
    const done = (await dryRes.json()).list;
    expect(done.state).toBe('dry-run-done');
    expect(done.dryRun.totalTexts).toBe(7);
    expect(done.dryRun.entries).toHaveLength(7);
    expect(done.dryRun.entries[0]).toMatchObject({
      maskedPhone: '***-0101',
      status: 'dry-run',
      statusLabel: 'dry run: would send',
      steps: ['queued', 'dry run: would send'],
    });
    expect(done.dryRun.entries[0].renderedText).toContain('Aloha Example Guardian One!');

    // 4. GET lists and GET list/:id return the saved list with dry-run log
    const listsRes = await env.request('group-texts/lists');
    expect(listsRes.status).toBe(200);
    const listsBody = await listsRes.json();
    expect(listsBody.lists).toHaveLength(1);
    expect(listsBody.lists[0]).toMatchObject({ id: saved.id, state: 'dry-run-done', title: 'Thanksgiving notice' });

    const oneRes = await env.request(`group-texts/list/${saved.id}`);
    expect(oneRes.status).toBe(200);
    const oneBody = await oneRes.json();
    expect(oneBody.list.dryRun.entries).toHaveLength(7);

    // HARD PRIVACY CHECK: zero full phone numbers in ANY API response OR in the Blobs store!
    const allPayloads = JSON.stringify([draftBody, saved, approved, done, listsBody, oneBody, [...env.listsStore._map.values()]]);
    expect(allPayloads).not.toMatch(/202[-.\s)]*555/);
    expect(allPayloads).not.toMatch(/\+1\d{10}/);
    expect(allPayloads).not.toContain(RENEE_PIN);
    expect(allPayloads).not.toContain(GABE_PIN);
  });

  it('refuses approve without PIN, with wrong PIN, with another person PIN, with wrong count, or with message warnings', async () => {
    const env = setup({ withStaff: true, actor: 'renee' });
    const saved = (await (await env.postJson('group-texts/save', {
      selections: thanksgivingSelections,
      includeStaff: true,
      template: validTemplate,
      referencedDates: ['2026-11-25'],
    })).json()).list;

    // Missing PIN -> 400
    expect((await env.postJson('group-texts/approve', { listId: saved.id, confirmCount: 7 })).status).toBe(400);
    expect((await env.postJson('group-texts/approve', { listId: saved.id, pin: '', confirmCount: 7 })).status).toBe(400);

    // Wrong PIN -> 422
    const wrongPin = await env.postJson('group-texts/approve', { listId: saved.id, pin: '9999', confirmCount: 7 });
    expect(wrongPin.status).toBe(422);
    expect((await wrongPin.json()).error).toBe('wrong_pin');

    // Another Admin person's PIN (Gabe's PIN while signed in as Renee) -> 422
    const otherAdminPin = await env.postJson('group-texts/approve', { listId: saved.id, pin: GABE_PIN, confirmCount: 7 });
    expect(otherAdminPin.status).toBe(422);

    // Wrong typed count -> 400 count_mismatch with expectedCount
    const wrongCount = await env.postJson('group-texts/approve', { listId: saved.id, pin: RENEE_PIN, confirmCount: 6 });
    expect(wrongCount.status).toBe(400);
    expect(await wrongCount.json()).toEqual({ error: 'count_mismatch', expectedCount: 7 });

    // Message with past date warning -> refused on approve (400 warnings_present)
    const warnSaved = (await (await env.postJson('group-texts/save', {
      selections: thanksgivingSelections,
      includeStaff: true,
      template: 'Reminder for 2026-11-20.',
    })).json()).list;
    const warnApprove = await env.postJson('group-texts/approve', { listId: warnSaved.id, pin: RENEE_PIN, confirmCount: 7 });
    expect(warnApprove.status).toBe(400);
    expect((await warnApprove.json()).error).toBe('warnings_present');
  });

  it('rebuilds right before approval, detects new recipients ("N new since preview" with who/why), and requires approving again', async () => {
    const env = setup({ withStaff: true, actor: 'gabe' });
    const saved = (await (await env.postJson('group-texts/save', {
      selections: thanksgivingSelections,
      includeStaff: true,
      template: validTemplate,
      referencedDates: ['2026-11-25'],
    })).json()).list;
    expect(saved.counts.totalTexts).toBe(7);

    // Before approval, a new Wednesday trial booking arrives in Airtable!
    env.fixture.students.push({ id: id('7'), fields: { [SF.name]: 'Example Late Trial', [GUARDIAN_LINKS[0]]: [id('g')] } });
    env.fixture.guardians.push({ id: id('g'), fields: { [NEW_GUARDIAN.first]: 'Example', [NEW_GUARDIAN.last]: 'Late Guardian', [NEW_GUARDIAN.phone]: '2025550198' } });
    env.fixture.attendances.push({ id: id('L'), fields: { [F.student]: [id('7')], [F.classLink]: [CLASS_WED], [F.date]: '2026-11-25', [F.detail]: 'Trial' } });

    // Approve attempt with old count (7) -> 409 list_changed with "1 new since preview" + who/why
    const changedRes = await env.postJson('group-texts/approve', {
      listId: saved.id,
      pin: GABE_PIN,
      confirmCount: 7,
    });
    expect(changedRes.status).toBe(409);
    const changedBody = await changedRes.json();
    expect(JSON.stringify(changedBody)).not.toMatch(/202[-.\s)]*555/);
    expect(changedBody.error).toBe('list_changed');
    expect(changedBody.changed).toBe(true);
    expect(changedBody.addedCount).toBe(1);
    expect(changedBody.removedCount).toBe(0);
    expect(changedBody.message).toBe('1 new since preview');
    expect(changedBody.added).toHaveLength(1);
    expect(changedBody.added[0]).toMatchObject({
      guardianName: 'Example Late Guardian',
      maskedPhone: '***-0198',
    });
    expect(changedBody.added[0].reasons[0].label).toContain('Coming on 2026-11-25');
    expect(changedBody.list.state).toBe('previewed');
    expect(changedBody.list.counts.totalTexts).toBe(8);

    // Re-approving with the new count (8) and Gabe's fresh PIN succeeds!
    const okRes = await env.postJson('group-texts/approve', {
      listId: saved.id,
      pin: GABE_PIN,
      confirmCount: 8,
    });
    expect(okRes.status).toBe(200);
    const approved = (await okRes.json()).list;
    expect(approved.state).toBe('approved');
    expect(approved.approval).toMatchObject({ role: 'gabe', confirmedCount: 8 });
  });

  it('returns 400 on unknown class ID and generic 503 without logging names/phones on upstream error', async () => {
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'debug'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')];
    try {
      const first = setup();
      const unknownRes = await first.request(`group-texts/preview?mode=enrollment&weekdays=wed&classIds=${id('9')}`);
      expect(unknownRes.status).toBe(400);
      expect(await unknownRes.json()).toEqual({ error: 'admin_request_failed' });

      const fresh = setup();
      vi.spyOn(fresh.client, 'adminClasses').mockRejectedValueOnce(new Error('Example Guardian One 202-555-0101 upstream fail'));
      const failRes = await fresh.request('group-texts/options');
      expect(failRes.status).toBe(503);
      expect(failRes.headers.get('cache-control')).toBe('no-store');
      expect(await failRes.json()).toEqual({ error: 'admin_request_failed' });
      expect((await fresh.request('group-texts/options')).status).toBe(200);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });

  it('skips inactive and credit classes in buildClassOptions', () => {
    const options = buildClassOptions(thanksgivingFixture().classes);
    expect(options.map((c) => c.id)).toEqual([CLASS_MON, CLASS_WED, CLASS_THU]);
  });
});

describe('Static no-transport & no-send guardrail (?raw)', () => {
  it('never imports or calls any SMS, Quo, Twilio, email, or send function in any group-texts module', () => {
    const sources = [
      ['netlify/admin/groupTexts.ts', groupTextsSource],
      ['netlify/admin/groupTextsLists.ts', groupTextsListsSource],
      ['src/admin/GroupTexts.tsx', groupTextsUiSource],
      ['src/admin/groupTextsApi.ts', groupTextsApiSource],
      ['src/admin/useGroupTexts.ts', useGroupTextsSource],
      ['src/admin/groupTextsTypes.ts', groupTextsTypesSource],
    ] as const;

    for (const [name, src] of sources) {
      // No imports of any SMS/send/ownerApproval/Quo/Twilio modules or functions
      const imports = [...src.matchAll(/import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/g)];
      for (const match of imports) {
        expect(match[0], `${name} must not import any send/SMS/Quo symbol`).not.toMatch(
          /\b(sendSms|sendText|reviewSend|sendOwnerApprovals|sendEmail|sendMail|quoRecent|openphone|twilio)\b/i,
        );
        expect(match[1], `${name} must not import SMS/Quo/ownerApproval module`).not.toMatch(
          /sms|quo|openphone|twilio|ownerApproval|contactShare/i,
        );
      }
      // No calls or endpoints to Quo, OpenPhone, Twilio, /api/sms, or Airtable write methods
      expect(src, `${name} must not reference texting endpoints or send functions`).not.toMatch(
        /\/api\/sms|api\.openphone\.com|openphone|twilio|\bsendSms\b|\breviewSend\b|\bsendOwnerApprovals\b|\bsendEmail\b|mailto:|sms:|tel:/i,
      );
      expect(src, `${name} must not perform Airtable writes`).not.toMatch(
        /\b(createRecord|updateRecord|deleteRecord|patchRecord)\b/,
      );
    }
  });
});
