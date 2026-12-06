import { describe, expect, it, vi } from 'vitest';
import { createAdminHandler, createAdminData, createAdminAirtable, readSquareAvailability } from '../netlify/functions/admin-app';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, F, HIST, SF, STU } from '../server/mapping.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { BM } from '../server/memberships.mjs';

const now = Date.parse('2026-11-20T21:00:00Z');
const secret = 'a'.repeat(48);
const testPinHash = hashPin('5472');
const env = {
  MIMA_ADMIN_APP: '1', AIRTABLE_PROFILE: 'test', SESSION_SECRET: secret, AIRTABLE_PAT: 'patFAKEmima.' + 'a'.repeat(64),
  MIMA_STUDIO_PIN_HASH: testPinHash, MIMA_COACH_PIN_HASH: testPinHash, MIMA_ADMIN_PIN_HASH: testPinHash,
  MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,renee_v:Office:Kelly,milo:Coach:Milo,office:Office:Kelly',
  MIMA_REVIEWER_GABE_PIN_HASH: testPinHash, MIMA_REVIEWER_RENEE_V_PIN_HASH: testPinHash, MIMA_REVIEWER_OFFICE_PIN_HASH: testPinHash,
  MIMA_REVIEWER_MILO_PIN_HASH: testPinHash,
};
const student = 'rec' + 's'.repeat(14);
const sibling = 'rec' + 'b'.repeat(14);
const cls = 'rec' + 'c'.repeat(14);
const enrollment = 'rec' + 'e'.repeat(14);
const otherEnrollment = 'rec' + 'o'.repeat(14);
const host = 'https://mima.example';
const notExpected = () => { throw new Error('Unexpected upstream call'); };

function setup(overrides: NodeJS.ProcessEnv = {}, fetchImpl: typeof fetch = notExpected) {
  const settings = { ...env, ...overrides };
  const cfg = loadSecureConfig(settings);
  const store = memoryStore();
  const client = createAdminAirtable(cfg, fetchImpl, (fn) => Promise.resolve().then(fn));
  const handler = createAdminHandler({ env: settings, store, fetchImpl, now: () => now, data: createAdminData(client, cfg.fields.absent) });
  const token = (role: string, sub?: string, at = now) => signSession({ role, sub, gymId: cfg.gymId, now: at }, secret).token;
  const device = token('device');
  const coach = token('coach');
  const gabe = token('reviewer', 'gabe');
  const req = (path: string, options: { device?: string; coach?: string; personal?: string; method?: string; origin?: string } = {}) => handler(
    new Request(`${host}/admin-api/${path}`, {
      method: options.method ?? 'GET',
      headers: { Origin: options.origin ?? host, Authorization: `Bearer ${options.device ?? device}`, 'X-Coach-Token': options.coach ?? coach,
        'X-Reviewer-Token': options.personal ?? gabe },
    }),
  );
  return { req, token, store };
}

function record(id: string, fields: Record<string, unknown>) {
  return { id, fields };
}

const classRecord = record(cls, {
  [CLS.name]: 'ID_01 - Mon 3:10pm - Mini Ninjas', [CLS.active]: 'Active: Current',
  fldDemoeAtpWskDkc: 8, fldDemoRJQzaYnEnv: 6, fldDemoewNvrcSVQW: 2,
});
const enrollmentRecord = (id: string, studentId: string, status = 'Enrolled!') => record(id, {
  fldDemoTYEQJkdOCx: [studentId], [ENR.classLink]: [cls], [ENR.status]: status, [ENR.firstDay]: '2026-06-15',
});
const currentRecord = (date: string, present: boolean, enr = enrollment, detail = 'Regular', id = student) => record(
  'rec' + date.replace(/-/g, '') + String(present), {
    [F.student]: [id], [F.classLink]: [cls], [F.date]: date,
    [F.enrollment]: [enr], [F.present]: present, [F.detail]: detail,
  },
);

describe('MiMA Admin server', () => {
  it('v1.14.18: MIMA_ADMIN_APP=0 (or MIMA_FLAG_DEFAULTS=0 with no flag) turns it off; all data gated by signed sessions', async () => {
    const fetchImpl = vi.fn(notExpected);
    const oldDefault = setup({ MIMA_ADMIN_APP: undefined, MIMA_FLAG_DEFAULTS: '0' }, fetchImpl);
    expect((await oldDefault.req('access')).status).toBe(404);
    const disabled = setup({ MIMA_ADMIN_APP: '0' }, fetchImpl);
    expect((await disabled.req('access')).status).toBe(404);
    const { req, token, store } = setup({}, fetchImpl);

    expect((await req('access', { device: '' })).status).toBe(401);
    expect((await req('classes', { coach: '', personal: token('reviewer', 'gabe') })).status).toBe(403);
    expect((await req('classes', { coach: token('admin'), personal: '' })).status).toBe(403);
    expect((await req('classes', { personal: token('reviewer', 'office') })).status).toBe(403);
    expect((await req('classes', { coach: token('coach', 'milo') })).status).toBe(403);
    expect((await req('classes', { coach: token('coach', 'renee_v') })).status).toBe(403);
    expect((await req('classes', { personal: token('reviewer', 'gabe', now - 31 * 60_000) })).status).toBe(403);
    expect((await req('square', { origin: 'https://outside.example' })).status).toBe(403);

    const access = await req('access', { coach: token('coach', 'renee_v'), personal: token('reviewer', 'renee_v') });
    expect(access.headers.get('cache-control')).toBe('no-store');
    expect(await access.json()).toEqual({ authorized: true, coaches: [{ key: 'renee_v', first: 'Kelly' }] });
    await store.set('coach-pins-v1', { coaches: { gabe: { disabled: true } } });
    expect((await req('billing')).status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('v1.14.35 (Gabe item 9): Renee (and Gabe) get the read views; Milo and other coaches are refused', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      expect(options?.method).toBe('GET');
      const table = new URL(String(input)).pathname.split('/').at(-1);
      return Response.json({ records: table === 'tblDemoYbCKcAQWGf' ? [record(student, { [SF.name]: 'Sample Student' })] : [] });
    });
    const { req, token, store } = setup({}, fetchImpl);
    const renee = { coach: token('coach', 'renee_v'), personal: token('reviewer', 'renee_v') };
    expect(await (await req('access', renee)).json()).toMatchObject({ authorized: true, coaches: [{ key: 'renee_v' }] });
    for (const path of ['classes', 'students', 'enrollments?scope=all', `students/${student}`]) {
      expect((await req(path, renee)).status).toBe(200);
    }
    // Milo signed in as himself (his coach session names him): refused before any data
    const milo = { coach: token('coach', 'milo'), personal: token('reviewer', 'milo') };
    expect((await req('access', milo)).status).toBe(403);
    for (const path of ['classes', 'students', `students/${student}`]) expect((await req(path, milo)).status).toBe(403);
    // Milo's personal session on a shared coach session: not authorized, and only Gabe / Renee are offered
    const shared = await (await req('access', { personal: token('reviewer', 'milo') })).json();
    expect(shared.authorized).toBe(false);
    expect(shared.coaches.map((c: { key: string }) => c.key).sort()).toEqual(['gabe', 'renee_v']);
    expect((await req('students', { personal: token('reviewer', 'milo') })).status).toBe(403);
    await store.set('coach-pins-v1', { coaches: { renee_v: { disabled: true } } });
    expect((await req('students', renee)).status).toBe(403);
    expect(fetchImpl).toHaveBeenCalled();
  });

  it('reads every class, follows pagination and scopes rates to the current enrollment and student', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/tblDemoSCRuFZWgTH')) {
        return Response.json(url.searchParams.has('offset') ? { records: [
          record('rec' + 'd'.repeat(14), { [CLS.name]: 'Empty class' }),
        ] } : { records: [classRecord], offset: 'class-page-2' });
      }
      if (url.pathname.endsWith('/tblDemouxUHCNlnbX')) return Response.json({ records: [
        enrollmentRecord(enrollment, student), enrollmentRecord(otherEnrollment, sibling, 'Enrolled! - Low/No Attendance (Spot Not Held)'),
      ] });
      if (url.pathname.endsWith('/tblDemoYbCKcAQWGf')) return Response.json({ records: [record(student, { [SF.name]: 'Test Learner' })] });
      if (url.pathname.endsWith('/tblDemoBtlcYXsjdg')) return Response.json({ records: [
        currentRecord('2026-11-01', true), currentRecord('2026-11-01', true), currentRecord('2026-11-08', false),
        currentRecord('2026-11-15', true, otherEnrollment), currentRecord('2026-11-16', true, enrollment, 'Make Up'),
        currentRecord('2026-11-17', true, enrollment, 'Regular', sibling), currentRecord('2026-11-20', false),
      ] });
      return notExpected();
    });
    const response = await setup({}, fetchImpl).req('classes');
    expect(response.status).toBe(200);
    const classes = await response.json();
    expect(classes).toHaveLength(2);
    expect(classes[0]).toMatchObject({ capacity: 8, filled: 6, available: 2, heldNotCounted: 0, overbooked: false, square: { status: 'unconfigured' }, enrollments: [
      { studentId: student, studentName: 'Test Learner', rate: { percent: 50, attended: 1, possible: 2 } },
    ] });
    expect(classes[1]).toMatchObject({ name: 'Empty class', capacity: null, enrollments: [] });
  });

  it('joins shared billing only to each student’s covered enrollments', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const table = new URL(String(input)).pathname.split('/').pop();
      const records: Record<string, unknown[]> = {
        tblDemojwblTISjAy: [record('plan', { [BM.name]: 'Family — Students — Family plan (Spark 123)',
          [BM.monthlyRate]: 0, [BM.members]: [student, sibling], [BM.enrollments]: [enrollment, otherEnrollment] })],
        tblDemoSCRuFZWgTH: [classRecord],
        tblDemouxUHCNlnbX: [enrollmentRecord(enrollment, student), enrollmentRecord(otherEnrollment, sibling)],
        tblDemoYbCKcAQWGf: [record(student, { [SF.name]: 'Test Learner' }), record(sibling, { [SF.name]: 'Sibling' }),
          record('rec' + 'u'.repeat(14), { [SF.name]: 'Unbilled' })],
      };
      return Response.json({ records: records[table ?? ''] ?? [] });
    });
    const response = await setup({}, fetchImpl).req('billing');
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.students).toMatchObject([
      { id: sibling, memberships: [{ name: 'Family plan', monthlyRate: 0, enrollments: [{ id: otherEnrollment }] }] },
      { id: student, memberships: [{ enrollments: [{ id: enrollment }] }] },
      { name: 'Unbilled', memberships: [] },
    ]);
  });

  it('excludes tagged Current rows and separates historical rank credits even when billing is missing', async () => {
    const current = { ...currentRecord('2026-11-03', true), id: 'rec' + 'r'.repeat(14) };
    const tagged = currentRecord('2026-11-04', true);
    const taggedId = 'rec' + 't'.repeat(14);
    const archivedId = 'rec' + 'h'.repeat(14);
    const overlapId = 'rec' + 'l'.repeat(14);
    const historical = (id: string, date: string, linked = true) => record(id, {
      [HIST.student]: [student], [HIST.date]: date, [HIST.code]: linked ? 'CREDIT' : 'AMU - Att. Make-Up',
      fldDemotFuCEdMxQY: linked ? 6 : undefined, fldDemoHYolvbSxMG: [cls], fldDemoWBiRvrquQU: linked ? [enrollment] : [],
    });
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      expect(options?.method).toBe('GET');
      const url = new URL(String(input));
      const table = url.pathname.split('/').pop();
      if (table === 'tblDemoBtlcYXsjdg') expect(url.searchParams.getAll('fields[]')).toContain('fldDemoZHoykdiCNX');
      if (table === 'tblDemojwblTISjAy') return Response.json({}, { status: 403 });
      const records: Record<string, unknown[]> = {
        tblDemoYbCKcAQWGf: [record(student, { [SF.first]: 'Test', [SF.last]: 'Learner', [SF.age]: '8yrs',
          [STU.enrollments]: [enrollment], fldDemorhALfUABLK: [current.id, taggedId], fldDemoMlrKOKKOfL: [archivedId, overlapId] })],
        tblDemoSCRuFZWgTH: [classRecord],
        tblDemouxUHCNlnbX: [enrollmentRecord(enrollment, student)],
        tblDemoBtlcYXsjdg: [current, { id: taggedId, fields: { ...tagged.fields, fldDemoZHoykdiCNX: true } }],
        tblDemopToUGowiRc: [historical(archivedId, '2025-11-04'), historical(overlapId, '2026-11-03', false)],
      };
      return Response.json({ records: records[table ?? ''] ?? [] });
    });
    const { req } = setup({ AIRTABLE_PROFILE: 'production' }, fetchImpl);
    const response = await req(`students/${student}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ name: 'Test Learner', age: 8, memberships: null, credits: [{ date: '2025-11-04', credits: 6 }], sessions: [
      { date: '2026-11-03', enrollmentIds: [enrollment] },
    ] });
    expect(await (await req('billing')).json()).toMatchObject({ students: [{ id: student, memberships: null }] });
  });

  it('rejects all student detail writes before reading or writing any data', async () => {
    const fetchImpl = vi.fn(notExpected);
    const { req, token } = setup({}, fetchImpl);
    for (const key of ['gabe', 'renee_v', 'milo']) {
      for (const method of ['PATCH', 'POST', 'PUT', 'DELETE']) {
        expect((await req(`students/${student}`, { method, coach: token('coach', key), personal: token('reviewer', key) })).status).toBe(405);
      }
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('returns a retryable 503 instead of partial class rates or student history', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      expect(options?.method).toBe('GET');
      const url = new URL(String(input));
      if (url.pathname.endsWith('/tblDemojwblTISjAy')) return Response.json({}, { status: 503 });
      if (url.pathname.endsWith('/tblDemoBtlcYXsjdg')) {
        if (url.searchParams.get('filterByFormula')?.includes('IS_AFTER')) return Response.json({}, { status: 429 });
        return Response.json({ records: [], offset: 'unexpected-id-page' });
      }
      if (url.pathname.endsWith('/tblDemoYbCKcAQWGf')) {
        return Response.json({ records: [record(student, { fldDemorhALfUABLK: ['rec' + 'a'.repeat(14)] })] });
      }
      return Response.json({ records: [] });
    });
    const { req } = setup({}, fetchImpl);
    const classes = await req('classes');
    expect(classes.status).toBe(503);
    expect(await classes.json()).toEqual({ error: 'admin_request_failed' });
    expect((await req(`students/${student}`)).status).toBe(503);
    expect((await req('billing')).status).toBe(503);
  });

  it('performs Square GETs only, checks the selected location, and distinguishes unknown stock', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.host).toBe('connect.squareup.com');
      expect(init?.method).toBe('GET');
      if (url.pathname.endsWith('/GNE4KBYBM5ZVCJUGJYACDVFF')) return Response.json({ object: {
        item_data: { variations: [{ id: 'variation', item_variation_data: { track_inventory: true } }] },
      } });
      if (url.pathname.endsWith('/IKWOK5GPL2AUK4OVK53HDEPC')) return Response.json({ object: {
        item_data: { variations: [{ id: 'variation2', item_variation_data: { track_inventory: false } }] },
      } });
      if (url.pathname.endsWith('/variation')) {
        expect(url.searchParams.get('location_ids')).toBe('location');
        return Response.json({ counts: [
          { catalog_object_id: 'variation', location_id: 'location', state: 'IN_STOCK', quantity: '2' },
          { catalog_object_id: 'variation', location_id: 'elsewhere', state: 'IN_STOCK', quantity: '99' },
        ] });
      }
      return Response.json({}, { status: 404 });
    });
    expect(await readSquareAvailability('server-only', 'location', fetchImpl)).toMatchObject({
      ID_01: { status: 'checked', available: 2 }, ID_02: { status: 'untracked' }, ID_03: { status: 'unavailable' },
    });
    fetchImpl.mockClear();
    expect(await readSquareAvailability(null, '', fetchImpl)).toMatchObject({ ID_01: { status: 'unconfigured' } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
