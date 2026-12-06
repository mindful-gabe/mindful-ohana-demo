// t292 (Gabe t292u + t293u, 19 Nov 2026): server side of the type pills, "Suggest as…" and Assisting / Junior assistant in Add
// student. Made-up record ids, PINs and names only; a fake Airtable in memory (nothing leaves the test).
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { DETAIL_EDIT_OPTIONS, DETAIL_EDIT_MAIN, DETAIL_EDIT_MORE, detailEditEnabled, detailToFields } from '../server/detailEdit.mjs';
// @ts-expect-error plain .mjs
import { suggestionFromBody } from '../server/suggestions.mjs';
// @ts-expect-error plain .mjs
import { WALKIN_DETAILS as SERVER_WALKIN, walkInToFields, newStudentToParts, roleFromDetail } from '../server/mapping.mjs';
import { WALKIN_DETAILS as CLIENT_WALKIN } from '../src/api/contract';
import { ADD_ALLOWED_DETAILS, ADD_PICKER_MORE, ADD_PICKER_PRIMARY, COACH_VIEW_MAIN_DETAILS, COACH_VIEW_MORE_DETAILS, DETAIL_EDIT_OPTIONS as CLIENT_EDIT_OPTIONS } from '../src/domain/attendanceDetail';

const NOW = Date.parse('2026-11-20T01:30:00Z'); // 3:30 PM HST, Thu 19 Nov
const TODAY = '2026-11-19';
const CA_T = 'tblDemoBtlcYXsjdg';
const F = { date: 'fldDemoGnUMhzyagw', student: 'fldDemoNGvSZjUkeG', detail: 'fldDemorSfWeITcDx', classLink: 'fldDemovHFTpZsbKZ', code: 'fldDemoDlyHcBZZkA', present: 'fldDemoRJZCnyniBR' };
const STU = 'recDemooWsskEfmUp';
const CLS = 'recDemoNXuiYrlCVC';
const ROW = 'recDemoyRSkgVSZSR';
const ROW_FUT = 'recDemosnzSAHPvZc';
const ROW_PH = 'recDemomNbWUBavjv';
const ROW_HID = 'recDemoHOhZgPmBbz';
const ROW_PAST = 'recDemobTQjtJehvQ';
const ADMIN = '739182';

function makeFetch() {
  const calls: { method: string; table: string; id?: string; body: any }[] = [];
  const base = (id: string, date: string, detail: string, student = STU) => ({ id, fields: { [F.date]: date, [F.student]: [student], [F.detail]: { id: 'selX', name: detail }, [F.classLink]: [CLS], [F.code]: 'P', [F.present]: true } });
  const rows: Record<string, any> = {
    [ROW]: base(ROW, TODAY, 'See Coach Note'),
    [ROW_FUT]: base(ROW_FUT, '2026-11-20', 'Regular'),
    [ROW_PH]: base(ROW_PH, TODAY, 'Trial', 'recDemoADzdQshCgM'),
    [ROW_HID]: base(ROW_HID, TODAY, 'Hidden by Coach'),
    [ROW_PAST]: base(ROW_PAST, '2026-11-18', 'Make Up'),
  };
  const fetch = async (url: string, init: any = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    const parts = decodeURIComponent(u.pathname).split('/').filter(Boolean);
    calls.push({ method, table: parts[2], id: parts[3], body });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    if (parts[2] === CA_T && parts[3] && method === 'GET') return rows[parts[3]] ? json(rows[parts[3]]) : json({ error: { type: 'NOT_FOUND' } }, 404);
    if (parts[2] === CA_T && parts[3] && method === 'PATCH') {
      const r = rows[parts[3]];
      const next = { ...r.fields };
      for (const [k, v] of Object.entries(body.fields)) next[k] = k === F.detail ? { id: 'selNew', name: v } : v;
      r.fields = next;
      return json(r);
    }
    return json({ records: [] });
  };
  return { fetch, calls, rows };
}

function setup(env: Record<string, string> = { MIMA_DETAIL_EDIT: '1' }) {
  const e: Record<string, string> = {
    AIRTABLE_PAT: 'patFAKEt292.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'),
    MIMA_ADMIN_PIN_HASH: hashPin(ADMIN), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', ...env,
  };
  const cfg = loadSecureConfig(e);
  const f = makeFetch();
  const client = createAirtableClient(cfg, { fetchImpl: f.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const store = memoryStore();
  const h = createSecureHandler(cfg, { client, store, now: () => NOW, fetchImpl: f.fetch });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
  const req = (path: string, o: { method?: string; body?: unknown; coach?: string | null; personal?: string | null } = {}) =>
    h(
      new Request(`http://x.test${path}`, {
        method: o.method || 'GET',
        headers: {
          Origin: 'http://x.test',
          Authorization: `Bearer ${tok('device')}`,
          ...(o.coach === null ? {} : { 'X-Coach-Token': o.coach ?? tok('coach') }),
          ...(o.personal ? { 'X-Reviewer-Token': o.personal } : {}),
          ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      }),
      { ip: '4.4.4.4' },
    );
  const personal = async () => {
    await req('/api/admin/coaches', { method: 'POST', coach: tok('admin'), body: { currentAdminPin: ADMIN, action: 'save', key: 'milo', first: 'Milo', title: 'Coach', newPin: '3691', confirmPin: '3691' } });
    const r = await req('/api/review/auth', { method: 'POST', coach: null, body: { reviewer: 'milo', pin: '3691' } });
    return (await r.json()).token as string;
  };
  return { cfg, f, store, req, tok, personal };
}

const patches = (f: ReturnType<typeof makeFetch>) => f.calls.filter((c) => c.method !== 'GET');

describe('t292 lists stay in step (client = server)', () => {
  it('Add student types: client WALKIN_DETAILS = server WALKIN_DETAILS = the Add student sheet; Assisting + Junior Assistant in, Coach out', () => {
    expect([...CLIENT_WALKIN]).toEqual([...SERVER_WALKIN]);
    expect([...ADD_ALLOWED_DETAILS].sort()).toEqual([...SERVER_WALKIN].sort());
    expect([...ADD_PICKER_PRIMARY, ...ADD_PICKER_MORE].sort()).toEqual([...SERVER_WALKIN].sort());
    expect(SERVER_WALKIN).toContain('Assisting');
    expect(SERVER_WALKIN).toContain('Junior Assistant');
    expect(SERVER_WALKIN).not.toContain('Coach');
    expect(ADD_PICKER_PRIMARY).toContain('Assisting');
    expect(ADD_PICKER_MORE[0]).toBe('Junior Assistant');
  });
  it('type pills: main + More rows = the server allowlist; no deprecated / placeholder / hidden / withdrawn / Zapier Misfire options', () => {
    expect(COACH_VIEW_MAIN_DETAILS).toEqual([...DETAIL_EDIT_MAIN]);
    expect(COACH_VIEW_MORE_DETAILS).toEqual([...DETAIL_EDIT_MORE]);
    expect(CLIENT_EDIT_OPTIONS).toEqual([...DETAIL_EDIT_OPTIONS]);
    expect(DETAIL_EDIT_MORE).toEqual(['Junior Assistant', 'Assistant', 'Coaching Staff', 'New To Class', 'Observing', 'See Coach Note', 'Parent Enrollment']);
    for (const n of DETAIL_EDIT_OPTIONS) expect(n).not.toMatch(/deprecated|placeholder|hidden|withdrawn|zapier|chose not/i);
  });
});

describe('t292 POST /api/attendance/:id/detail', () => {
  it('flag (v1.14.18, Gabe t387u): ON by default on TEST and LIVE; =0 (or MIMA_FLAG_DEFAULTS=0) turns it off', async () => {
    expect(detailEditEnabled({})).toBe(true);
    expect(detailEditEnabled({ MIMA_DETAIL_EDIT: '0' })).toBe(false);
    expect(detailEditEnabled({ MIMA_FLAG_DEFAULTS: '0' })).toBe(false);
    expect(detailEditEnabled({ MIMA_DETAIL_EDIT: '1', MIMA_FLAG_DEFAULTS: '0' })).toBe(true);
    const off = setup({ MIMA_DETAIL_EDIT: '0' });
    expect(off.cfg.detailEdit).toBe(false);
    expect(await (await off.req('/api/detail-edit', { coach: null })).json()).toMatchObject({ enabled: false });
    const p = await off.personal();
    const r = await off.req(`/api/attendance/${ROW}/detail`, { method: 'POST', personal: p, body: { detail: 'Junior Assistant' } });
    expect(r.status).toBe(404);
    expect((await r.json()).error).toBe('detail_edit_off');
    expect(patches(off.f).filter((c) => c.table === CA_T)).toHaveLength(0);
  });

  it('allowlist: exactly { detail } with an allowed option, anything else 400 field_not_allowed', () => {
    expect(detailToFields({ detail: 'Junior Assistant' })).toEqual({ fldDemorSfWeITcDx: 'Junior Assistant' });
    for (const bad of [{ detail: 'Hidden by Coach' }, { detail: 'Zapier Misfire' }, { detail: 'Recently Withdrawn (Switched/Cancelled)' }, { detail: 'junior assistant' }, { detail: 'Junior Assistant', attendance_code: 'P' }, { attendanceDetail: 'Coach' }, {}]) {
      expect(() => detailToFields(bad), JSON.stringify(bad)).toThrow();
    }
  });

  it('needs a coach session AND the personal coach PIN: the shared coach PIN alone gets 403, like texting', async () => {
    const s = setup();
    expect((await s.req(`/api/attendance/${ROW}/detail`, { method: 'POST', coach: null, body: { detail: 'Junior Assistant' } })).status).toBe(403);
    const shared = await s.req(`/api/attendance/${ROW}/detail`, { method: 'POST', body: { detail: 'Junior Assistant' } });
    expect(shared.status).toBe(403);
    expect((await shared.json()).error).toBe('personal_pin_required');
    // the studio (device) session is not a coach session
    const p = await s.personal();
    expect((await s.req(`/api/attendance/${ROW}/detail`, { method: 'POST', coach: s.tok('device'), personal: p, body: { detail: 'Junior Assistant' } })).status).toBe(403);
    expect(patches(s.f).filter((c) => c.table === CA_T)).toHaveLength(0);
  });

  it('writes ONLY attendance_detail on one record, typecast off, re-reading the row first; audit line in Blobs detaillog:<HST date>', async () => {
    const s = setup();
    const p = await s.personal();
    const r = await s.req(`/api/attendance/${ROW}/detail`, { method: 'POST', personal: p, body: { detail: 'Junior Assistant' } });
    expect(r.status).toBe(200);
    const row = await r.json();
    expect(row.attendanceDetail).toBe('Junior Assistant');
    expect(row.role).toBe('junior_assistant');
    const ca = s.f.calls.filter((c) => c.table === CA_T);
    expect(ca.map((c) => c.method)).toEqual(['GET', 'PATCH']); // re-read, then one PATCH
    const patch = ca[1];
    expect(patch.id).toBe(ROW);
    expect(patch.body).toEqual({ fields: { fldDemorSfWeITcDx: 'Junior Assistant' }, typecast: false, returnFieldsByFieldId: true });
    for (const never of ['fldDemoDlyHcBZZkA', 'fldDemoRJZCnyniBR', 'fldDemoIDYovaNRnm', 'fldDemokhjzjzRaPH', 'fldDemorwnnKrMePt']) expect(Object.keys(patch.body.fields)).not.toContain(never);
    const log = await s.store.get(`detaillog:${TODAY}`);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ rowId: ROW, studentId: STU, before: 'See Coach Note', after: 'Junior Assistant', by: 'milo' });
    expect(Object.keys(log[0]).sort()).toEqual(['after', 'at', 'before', 'by', 'rowId', 'studentId']);
    expect(JSON.stringify(log)).not.toMatch(/3691|token|pin/i);
    // same value again: no second write
    const again = await s.req(`/api/attendance/${ROW}/detail`, { method: 'POST', personal: p, body: { detail: 'Junior Assistant' } });
    expect((await again.json()).unchanged).toBe(true);
    expect(patches(s.f).filter((c) => c.table === CA_T)).toHaveLength(1);
    // a past row is fine (today or past)
    expect((await s.req(`/api/attendance/${ROW_PAST}/detail`, { method: 'POST', personal: p, body: { detail: 'Regular' } })).status).toBe(200);
  });

  it('refuses future, placeholder-linked and hidden rows, bad bodies and bad ids, with no write', async () => {
    const s = setup();
    const p = await s.personal();
    const post = (id: string, body: unknown) => s.req(`/api/attendance/${id}/detail`, { method: 'POST', personal: p, body });
    const fut = await post(ROW_FUT, { detail: 'Trial' });
    expect(fut.status).toBe(400);
    expect((await fut.json()).error).toBe('future_date');
    const ph = await post(ROW_PH, { detail: 'Trial' });
    expect(ph.status).toBe(409);
    expect((await ph.json()).error).toBe('placeholder');
    const hid = await post(ROW_HID, { detail: 'Regular' });
    expect(hid.status).toBe(409);
    expect((await hid.json()).error).toBe('hidden');
    const bad = await post(ROW, { detail: 'Hidden by Coach' });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe('field_not_allowed');
    expect((await post(ROW, { detail: 'Coach', attendance_code: 'P' })).status).toBe(400);
    expect((await post('recBAD', { detail: 'Coach' })).status).toBe(400);
    expect((await s.req(`/api/attendance/${ROW}/detail`, { method: 'PATCH', personal: p, body: { detail: 'Coach' } })).status).toBe(405);
    expect(patches(s.f).filter((c) => c.table === CA_T)).toHaveLength(0);
    expect(await s.store.get(`detaillog:${TODAY}`)).toBeNull();
  });
});

describe('t292 Add student: Assisting and Junior Assistant', () => {
  it('walk-in and new-student rows take the new types; role select stays "student", Present = true, never attendance_code / enrollment_linked', () => {
    for (const detail of ['Assisting', 'Junior Assistant']) {
      const f = walkInToFields({ studentId: STU, classId: CLS, date: TODAY, detail }, TODAY);
      expect(f.fldDemorSfWeITcDx).toBe(detail);
      expect(f.fldDemorwnnKrMePt).toBe('student');
      expect(f.fldDemoRJZCnyniBR).toBe(true);
      expect(Object.keys(f)).not.toContain('fldDemoDlyHcBZZkA');
      expect(Object.keys(f)).not.toContain('fldDemokhjzjzRaPH');
      const parts = newStudentToParts({ firstName: 'Test', lastName: 'Kid', guardianName: 'Pat Kid', guardianPhone: '8085550100', classId: CLS, date: TODAY, detail }, TODAY);
      const row = parts.row('recDemoWGeFLhZUik');
      expect(row.fldDemorSfWeITcDx).toBe(detail);
      expect(row.fldDemorwnnKrMePt).toBe('student');
      expect(Object.keys(row)).not.toContain('fldDemoDlyHcBZZkA');
    }
    expect(() => walkInToFields({ studentId: STU, classId: CLS, date: TODAY, detail: 'Coach' }, TODAY)).toThrow();
    // the roster shows the grey JR ASSISTANT pill from the row's type
    expect(roleFromDetail('Junior Assistant')).toBe('junior_assistant');
    expect(roleFromDetail('Assisting')).toBe('assistant');
  });
});

describe('t292 /api/enrollment-suggestions (Blobs only, never an Enrollment)', () => {
  const body = (o: Record<string, unknown> = {}) => ({
    classId: CLS, date: TODAY, proposedDetail: 'Junior Assistant', studentId: STU, newStudent: null, source: 'coach-view',
    notes: 'Suggested by Coach Milo from Student details on Thu 3:10pm Mini Ninjas, Thu, Nov 19, 2026: Suggest as recurring assistant.',
    clientRequestId: 'sug_t292_test_0001', studentName: 'Test Kid', classLabel: 'Thu 3:10pm Mini Ninjas', label: 'Suggest as recurring assistant', ...o,
  });
  it('POST needs a coach session; files once; same request or same student+class+type in 7 days is a duplicate; no Airtable call', async () => {
    const s = setup();
    expect((await s.req('/api/enrollment-suggestions', { method: 'POST', coach: null, body: body() })).status).toBe(403);
    const r = await s.req('/api/enrollment-suggestions', { method: 'POST', body: body() });
    expect(r.status).toBe(201);
    const first = await r.json();
    expect(first.status).toBe('queued');
    const again = await (await s.req('/api/enrollment-suggestions', { method: 'POST', body: body() })).json();
    expect(again).toMatchObject({ id: first.id, duplicate: true });
    const sameKind = await (await s.req('/api/enrollment-suggestions', { method: 'POST', body: body({ clientRequestId: 'sug_t292_test_0002' }) })).json();
    expect(sameKind).toMatchObject({ id: first.id, duplicate: true });
    // a different proposal is a new one
    expect((await s.req('/api/enrollment-suggestions', { method: 'POST', body: body({ clientRequestId: 'sug_t292_test_0003', proposedDetail: 'Enrolled!' }) })).status).toBe(201);
    expect(s.f.calls).toHaveLength(0); // nothing went to Airtable
    expect((await s.store.get('suggestions')).length).toBe(2);
  });
  it('GET lists for the Admin session only (Office), newest first, with student, class, date, label and who', async () => {
    const s = setup();
    await s.req('/api/enrollment-suggestions', { method: 'POST', body: body() });
    expect((await s.req('/api/enrollment-suggestions')).status).toBe(403); // coach session is not Admin
    const list = await (await s.req('/api/enrollment-suggestions', { coach: s.tok('admin') })).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ studentName: 'Test Kid', classLabel: 'Thu 3:10pm Mini Ninjas', date: TODAY, label: 'Suggest as recurring assistant', proposedDetail: 'Junior Assistant', by: 'coach session', status: 'queued' });
  });
  it('validates: allowed keys and proposals only, no field ids, no phones stored', () => {
    expect(() => suggestionFromBody(body({ proposedDetail: 'Hidden by Coach' }))).toThrow();
    expect(() => suggestionFromBody(body({ fields: { x: 1 } }))).toThrow();
    expect(() => suggestionFromBody(body({ notes: 'set fldDemoqJSITiVjfF' }))).toThrow();
    const n = suggestionFromBody(body({ studentId: null, newStudent: { fullName: 'New Kid', guardianName: 'Pat Kid', guardianPhone: '+18085550100' } }));
    expect(n.newStudent.guardianPhone).toBe('');
  });
});

describe('t292 LIVE env: the type-pill write is OFF', () => {
  it('production profile, live base, no MIMA_DETAIL_EDIT -> ON (v1.14.18 default); version 1.14.152', () => {
    const cfg = loadSecureConfig({ AIRTABLE_PAT: 'patFAKEt292live.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), AIRTABLE_PROFILE: 'production', AIRTABLE_BASE_ID: LIVE_BASE_ID });
    expect(cfg.detailEdit).toBe(true);
    expect(cfg.version).toBe('1.14.152');
  });
});
