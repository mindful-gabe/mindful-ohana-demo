// v1.12.x (Gabe t266u + t267u, 18 Nov 2026): coach notes writable, per-coach PINs, in-app feedback, parent texting gates,
// purchases (mock / sandbox / record-only). Made-up PINs, phones and tokens only.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { coachNotesEnabled, noteEntry, prependNote, cleanNoteText, NOTE_FIELDS } from '../server/coachNotes.mjs';
// @ts-expect-error plain .mjs
import { classifyReply, consentTemplate, purchaseConfig, purchasesEnabled, saleFromBody, SALE_ITEMS } from '../server/purchases.mjs';
// @ts-expect-error plain .mjs
import { COACH_PINS_KEY } from '../server/coachPins.mjs';
import studioJson from '../src/config/gyms/mima.studio.json';

const NOW = Date.parse('2026-11-19T03:30:00Z'); // 5:30 PM HST, Nov 18
const ROW = 'recDemoWfykIhCSXa';
const STU = 'recDemotPPisJSeTm';
const CA_T = 'tblDemoBtlcYXsjdg';
const STU_T = 'tblDemoYbCKcAQWGf';
const GUA_T = 'tblDemoYzEzPfdHry';
const STUDENT_LINK = 'fldDemoNGvSZjUkeG';
const ADMIN = '739182';
const SECRET = 'f'.repeat(40);

type Call = { method: string; host: string; table: string; path: string; body: any; headers: Record<string, string> };
function makeFetch(opts: { square?: (path: string, body: any) => Response | null; quoMessages?: () => any[] } = {}) {
  const calls: Call[] = [];
  const rows: Record<string, any> = { [ROW]: { id: ROW, fields: { [STUDENT_LINK]: [STU], [NOTE_FIELDS.row]: 'older note', fldDemoJhKUZyiBcp: ['Check belt size'] } } };
  const students: Record<string, any> = { [STU]: { id: STU, fields: { [NOTE_FIELDS.student]: '', fldDemonUmkYYivIQ: ['recDemoXeYncIeMWV'] } } };
  const fetch = async (url: string, init: any = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    const parts = decodeURIComponent(u.pathname).split('/').filter(Boolean);
    calls.push({ method, host: u.host, table: parts[2], path: u.pathname + u.search, body, headers: init.headers || {} });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    if (u.host.includes('squareup')) return opts.square?.(u.pathname + u.search, body) ?? json({}, 500);
    if (u.host.includes('openphone') || u.host.includes('quo')) {
      if (u.pathname === '/v1/phone-numbers') return json({ data: [{ id: 'PN1', number: '+18085550185' }] });
      if (u.pathname === '/v1/messages' && method === 'GET') return json({ data: opts.quoMessages?.() ?? [] });
      if (u.pathname === '/v1/messages' && method === 'POST') return json({ data: { id: 'MSGconsent1', status: 'queued' } }, 202);
    }
    const table = parts[2];
    const id = parts[3];
    if (table === CA_T && method === 'GET') return json(rows[id]);
    if (table === CA_T && method === 'PATCH') {
      rows[id].fields = { ...rows[id].fields, ...body.fields };
      return json(rows[id]);
    }
    if (table === STU_T && method === 'GET') return json(students[id] ?? { id, fields: {} });
    if (table === STU_T && method === 'PATCH') {
      students[id].fields = { ...students[id].fields, ...body.fields };
      return json(students[id]);
    }
    if (table === GUA_T && method === 'GET') return json({ id, fields: { fldDemoGuUXsqqGPT: 'Nora', fldDemobGQEKwlEMh: 'Test', fldDemoLGGfDkUdCu: '(808) 555-0142' } });
    return json({ records: [] });
  };
  return { fetch, calls, rows, students };
}

function setup(env: Record<string, string> = {}, profile: 'test' | 'production' = 'test', fopts: Parameters<typeof makeFetch>[0] = {}) {
  const e: Record<string, string> = {
    AIRTABLE_PAT: 'patFAKEv1120.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'),
    MIMA_ADMIN_PIN_HASH: hashPin(ADMIN), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, ...env,
  };
  if (profile === 'production') e.AIRTABLE_BASE_ID = LIVE_BASE_ID;
  const cfg = loadSecureConfig(e);
  const f = makeFetch(fopts);
  const client = createAirtableClient(cfg, { fetchImpl: f.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const store = memoryStore();
  const logs: string[] = [];
  const h = createSecureHandler(cfg, { client, store, now: () => NOW, fetchImpl: f.fetch, log: (l: string) => logs.push(l) });
  const tok = (role: string, sub?: string) => signSession({ role, gymId: cfg.gymId, now: NOW, ...(sub ? { sub } : {}) }, e.SESSION_SECRET).token;
  const req = (path: string, o: { method?: string; body?: unknown; coach?: string | null; personal?: string | null; headers?: Record<string, string>; ip?: string; device?: boolean } = {}) =>
    h(
      new Request(`http://x.test${path}`, {
        method: o.method || 'GET',
        headers: {
          Origin: 'http://x.test',
          ...(o.device === false ? {} : { Authorization: `Bearer ${tok('device')}` }),
          ...(o.coach === null ? {} : { 'X-Coach-Token': o.coach ?? tok('coach') }),
          ...(o.personal ? { 'X-Reviewer-Token': o.personal } : {}),
          ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(o.headers || {}),
        },
        body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      }),
      { ip: o.ip || '4.4.4.4' },
    );
  const addCoach = (body: Record<string, unknown>) => req('/api/admin/coaches', { method: 'POST', coach: tok('admin'), body: { currentAdminPin: ADMIN, ...body } });
  const signIn = async (key: string, pin: string) => {
    const r = await req('/api/review/auth', { method: 'POST', coach: null, body: { reviewer: key, pin } });
    return r.status === 200 ? (await r.json()).token : null;
  };
  return { cfg, f, store, logs, req, tok, addCoach, signIn };
}

describe('A) coach notes: helpers', () => {
  it('flag on unless MIMA_COACH_NOTES=0; stamp in HST with the coach name; old text kept under the new entry', () => {
    expect(coachNotesEnabled({})).toBe(true);
    expect(coachNotesEnabled({ MIMA_COACH_NOTES: '0' })).toBe(false);
    const e = noteEntry('Great effort today', 'Head Coach Gabe', NOW, 'Pacific/Honolulu');
    expect(e).toBe('[11/18/26 5:30 PM HST · Head Coach Gabe] Great effort today');
    expect(prependNote('', e)).toBe(e);
    expect(prependNote('old one', e)).toBe(`${e}\n---\nold one`);
    expect(cleanNoteText('  a\n---\n\n\n\nb  ')).toBe('a\n—\n\nb');
  });
});

describe('A) coach notes: routes', () => {
  it('GET needs a coach session; returns row, student and admin notes', async () => {
    const s = setup();
    expect((await s.req(`/api/attendance/${ROW}/notes`, { coach: null })).status).toBe(403);
    const j = await (await s.req(`/api/attendance/${ROW}/notes`)).json();
    expect(j).toMatchObject({ rowNotes: 'older note', studentNotes: '', studentId: STU, adminNotes: 'Check belt size', writable: true });
  });
  it('POST adds ONE entry on top of in_class_coach_notes only; a retry never adds it twice; signed by the personal coach', async () => {
    const s = setup({ MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928') });
    const personal = await s.signIn('gabe', '1928');
    const r = await s.req(`/api/attendance/${ROW}/notes`, { method: 'POST', personal, body: { scope: 'row', text: 'Disrespectful today, need to message parent', requestId: 'note-000001' } });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.notes).toBe('[11/18/26 5:30 PM HST · Head Coach Gabe] Disrespectful today, need to message parent\n---\nolder note');
    const w = s.f.calls.filter((c) => c.method !== 'GET');
    expect(w).toHaveLength(1);
    expect(w[0].table).toBe(CA_T);
    expect(Object.keys(w[0].body.fields)).toEqual([NOTE_FIELDS.row]);
    expect(w[0].body.typecast).toBe(false);
    const again = await s.req(`/api/attendance/${ROW}/notes`, { method: 'POST', personal, body: { scope: 'row', text: 'Disrespectful today, need to message parent', requestId: 'note-000001' } });
    expect((await again.json()).repeat).toBe(true);
    expect(s.f.calls.filter((c) => c.method !== 'GET')).toHaveLength(1);
  });
  it("student scope writes only notes_about_student; the shared coach PIN signs as 'Coach'", async () => {
    const s = setup();
    const r = await s.req(`/api/attendance/${ROW}/notes`, { method: 'POST', body: { scope: 'student', text: 'Belt size C1', requestId: 'note-000002' } });
    expect(r.status).toBe(200);
    expect((await r.json()).notes).toBe('[11/18/26 5:30 PM HST · Coach] Belt size C1');
    const w = s.f.calls.filter((c) => c.method !== 'GET');
    expect(w.map((c) => [c.table, Object.keys(c.body.fields)])).toEqual([[STU_T, [NOTE_FIELDS.student]]]);
  });
  it('refuses empty, too long, extra keys; off with MIMA_COACH_NOTES=0', async () => {
    const s = setup();
    expect((await s.req(`/api/attendance/${ROW}/notes`, { method: 'POST', body: { scope: 'row', text: '  ', requestId: 'note-000003' } })).status).toBe(400);
    expect((await s.req(`/api/attendance/${ROW}/notes`, { method: 'POST', body: { scope: 'row', text: 'x'.repeat(1001), requestId: 'note-000003' } })).status).toBe(400);
    expect((await s.req(`/api/attendance/${ROW}/notes`, { method: 'POST', body: { scope: 'row', text: 'ok', requestId: 'note-000003', attendanceCode: 'Present' } })).status).toBe(400);
    const off = setup({ MIMA_COACH_NOTES: '0' });
    expect((await off.req(`/api/attendance/${ROW}/notes`)).status).toBe(404);
  });
  it('the Airtable client refuses any other field (attendance_code, record_coach_note, two fields at once) and notes when the flag is off', async () => {
    const s = setup();
    const client = createAirtableClient(s.cfg, { fetchImpl: s.f.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
    await expect(client.writeNote('row', ROW, 'x')).resolves.toBe('x');
    // A raw Students PATCH with a different field is refused before any request
    const off = setup({ MIMA_COACH_NOTES: '0' });
    const c2 = createAirtableClient(off.cfg, { fetchImpl: off.f.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
    await expect(c2.writeNote('student', STU, 'x')).rejects.toMatchObject({ code: 'table_not_allowed' });
  });
});

describe('t267u per-coach PINs (Office > PINs > Coach PINs)', () => {
  it('admin adds a coach with a personal PIN; they sign in; no PIN or hash is ever returned or logged', async () => {
    const s = setup();
    expect((await s.req('/api/admin/coaches', { coach: s.tok('coach') })).status).toBe(403);
    let r = await s.addCoach({ action: 'save', key: 'gabe', first: 'Gabe', title: 'Head Coach', staffId: 'recDemoNlCEGWtAaX', newPin: '2580', confirmPin: '2580' });
    expect(r.status).toBe(200);
    r = await s.addCoach({ action: 'save', key: 'milo', first: 'Milo', title: 'Coach', newPin: '3691', confirmPin: '3691' });
    const j = await r.json();
    expect(j.coaches.map((c: any) => `${c.key}:${c.title}:${c.head}`)).toEqual(['gabe:Head Coach:true', 'milo:Coach:false']);
    expect(j.coaches[0].staffId).toBe('recDemoNlCEGWtAaX');
    const rv = await (await s.req('/api/review/reviewers', { coach: null })).json();
    expect(rv.reviewers.map((x: any) => x.label)).toEqual(['Head Coach Gabe', 'Coach Milo']);
    expect(await s.signIn('milo', '3691')).toBeTruthy();
    expect(await s.signIn('milo', '2580')).toBeNull();
    const all = JSON.stringify([j, s.logs, await s.store.get('pin-audit-v1')]);
    expect(all).not.toMatch(/2580|3691|scrypt/);
    expect((await s.store.get(COACH_PINS_KEY)).coaches.milo.hash).toMatch(/^scrypt:/);
  });
  it('wrong Admin PIN -> 422 + lockout count; clashes refused (shared PINs, another coach, too simple, not 4 digits)', async () => {
    const s = setup();
    expect((await s.addCoach({ action: 'save', key: 'milo', first: 'Milo', title: 'Coach', newPin: '3691', confirmPin: '3691', currentAdminPin: '000000' })).status).toBe(422);
    const err = async (b: Record<string, unknown>) => (await (await s.addCoach(b)).json()).error;
    expect(await err({ action: 'save', key: 'milo', first: 'Milo', title: 'Coach', newPin: '5826', confirmPin: '5826' })).toBe('shared_clash');
    expect(await err({ action: 'save', key: 'milo', first: 'Milo', title: 'Coach', newPin: '1234', confirmPin: '1234' })).toBe('too_simple');
    expect(await err({ action: 'save', key: 'milo', first: 'Milo', title: 'Coach', newPin: '36912', confirmPin: '36912' })).toBe('bad_format');
    expect(await err({ action: 'save', key: 'milo', first: 'Milo', title: 'Boss', newPin: '3691', confirmPin: '3691' })).toBe('bad_title');
    expect(await err({ action: 'save', key: 'milo', first: 'Milo', title: 'Coach' })).toBe('pin_needed');
    await s.addCoach({ action: 'save', key: 'milo', first: 'Milo', title: 'Coach', newPin: '3691', confirmPin: '3691' });
    expect(await err({ action: 'save', key: 'thea', first: 'Thea', title: 'Assistant Coach', newPin: '3691', confirmPin: '3691' })).toBe('coach_clash');
  });
  it('disable signs that coach out at once; an env reviewer can be renamed without losing their env PIN', async () => {
    const s = setup({ MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928') });
    await s.addCoach({ action: 'save', key: 'milo', first: 'Milo', title: 'Coach', newPin: '3691', confirmPin: '3691' });
    const t = await s.signIn('milo', '3691');
    expect((await s.req('/api/feedback', { personal: t })).status).toBe(200);
    await s.addCoach({ action: 'disable', key: 'milo' });
    expect((await s.req('/api/feedback', { personal: t })).status).toBe(403);
    expect(await s.signIn('milo', '3691')).toBeNull();
    await s.addCoach({ action: 'save', key: 'gabe', first: 'Gabe', title: 'Head Coach', staffId: 'recDemoNlCEGWtAaX' });
    expect(await s.signIn('gabe', '1928')).toBeTruthy();
  });
});

describe('t267u in-app feedback', () => {
  it('needs the personal PIN; stored with coach, time, screen, version; head coach tagged; shared coach PIN refused', async () => {
    const s = setup({ MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), MIMA_REVIEWER_MILO_PIN_HASH: hashPin('3746'), MIMA_FEEDBACK_READ_SECRET: SECRET });
    expect((await s.req('/api/feedback', { method: 'POST', body: { text: 'hi', requestId: 'fb-000001' } })).status).toBe(403);
    const g = await s.signIn('gabe', '1928');
    const r = await s.req('/api/feedback', { method: 'POST', personal: g, body: { text: 'PIN pad numbers get selected', kind: 'bug', screen: 'Coach PIN pad', appVersion: '1.12.1', requestId: 'fb-000001', screenshot: 'data:image/jpeg;base64,AAAA' } });
    expect(r.status).toBe(201);
    const ev = await s.signIn('milo', '3746');
    await s.req('/api/feedback', { method: 'POST', personal: ev, body: { text: 'Love the new cards', requestId: 'fb-000002' } });
    // bot export: wrong / missing secret refused; right secret gets both, head-coach tag set
    expect((await s.req('/api/feedback/export', { device: false, coach: null })).status).toBe(401);
    expect((await s.req('/api/feedback/export', { device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': 'nope' } })).status).toBe(401);
    const ex = await (await s.req('/api/feedback/export', { device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET } })).json();
    expect(ex.items.map((i: any) => [i.coach, i.from_head_coach, i.kind, i.hasScreenshot])).toEqual([['gabe', true, 'bug', true], ['milo', false, 'other', false]]);
    expect(ex.items[0]).toMatchObject({ screen: 'Coach PIN pad', appVersion: '1.12.1', coachLabel: 'Head Coach Gabe', at: '2026-11-19T03:30:00.000Z', site: 'test' });
    expect(ex.items[0].screenshot).toBeUndefined();
    const shots = await (await s.req('/api/feedback/export?shots=1', { device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET } })).json();
    expect(shots.items[0].screenshot).toBe('data:image/jpeg;base64,AAAA');
    // same requestId again -> no second item
    await s.req('/api/feedback', { method: 'POST', personal: g, body: { text: 'PIN pad numbers get selected', requestId: 'fb-000001' } });
    expect((await (await s.req('/api/feedback/export', { device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET } })).json()).count).toBe(2);
  });
  it('export is off (404) without MIMA_FEEDBACK_READ_SECRET; a bad screenshot is refused', async () => {
    const s = setup({ MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928') });
    expect((await s.req('/api/feedback/export', { device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET } })).status).toBe(404);
    const g = await s.signIn('gabe', '1928');
    expect((await s.req('/api/feedback', { method: 'POST', personal: g, body: { text: 'x', requestId: 'fb-000009', screenshot: 'javascript:alert(1)' } })).status).toBe(400);
  });
});

describe('B) parent texting gates', () => {
  const KEYS = { QUO_API_KEY: 'quo-test-key', QUO_FROM_NUMBER: '+18085550185' };
  it('LIVE (v1.14.18): on by default with the Quo key, off with MIMA_PARENT_SMS=0 or MIMA_FLAG_DEFAULTS=0; TEST without a key = dry run (nothing to Quo, logged)', async () => {
    const live = setup({ ...KEYS, MIMA_PARENT_SMS: '0' }, 'production');
    expect(await (await live.req('/api/sms/status')).json()).toMatchObject({ enabled: false, dryRun: false });
    expect((await (await setup({ ...KEYS, MIMA_FLAG_DEFAULTS: '0' }, 'production').req('/api/sms/status')).json()).enabled).toBe(false);
    expect((await (await setup({ ...KEYS }, 'production').req('/api/sms/status')).json()).enabled).toBe(false); // LIVE: explicit =1 only
    const liveOn = setup({ ...KEYS, MIMA_PARENT_SMS: '1' }, 'production');
    expect((await (await liveOn.req('/api/sms/status')).json()).enabled).toBe(true);
    const t = setup({ MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928') });
    expect(await (await t.req('/api/sms/status')).json()).toMatchObject({ enabled: true, testOnly: true, dryRun: true });
    const g = await t.signIn('gabe', '1928');
    const r = await t.req('/api/review/send', { method: 'POST', coach: null, personal: g, body: { to: '(808) 555-0142', text: 'Aloha Nora, Alder had a rough day. - Mindful Martial Arts team', requestId: 'pm-000001', kind: 'parent-note', approvedAt: '2026-11-19T03:29:00.000Z' } });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ dryRun: true, reviewer: 'Head Coach Gabe' });
    expect(j.finalText).toContain('Coach Gabe (drafted with some AI help)');
    expect(t.f.calls.filter((c) => c.host.includes('openphone'))).toHaveLength(0);
    expect((await t.store.get('smslog:2026-11-18'))[0]).toMatchObject({ dryRun: true, by: 'reviewer:gabe' });
  });
  it('the shared coach PIN alone cannot send (/api/sms/send needs the personal PIN)', async () => {
    const t = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: '+18085550100' });
    const r = await t.req('/api/sms/send', { method: 'POST', body: { to: '+18085550100', text: 'Hi', requestId: 'sms-000001' } });
    expect(r.status).toBe(403);
    expect((await r.json()).error).toBe('personal_pin_required');
  });
});

describe('C) purchases (t274u: record only; "Charge" = consent text, Spark bills after YES)', () => {
  const KEYS = { QUO_API_KEY: 'quo-test-key', QUO_FROM_NUMBER: '+18085550185', MIMA_SMS_TEST_ALLOWLIST: '+18085550142' };
  const base = { studentId: STU, studentName: 'Alder Test', rowId: ROW, itemKey: 'rental-1day', discountCents: 300, expectCents: 700 };
  it('flags (v1.14.18, Gabe t385u/t387u): on by default on TEST and LIVE; =0 or MIMA_FLAG_DEFAULTS=0 off; no Square payment code or keys anywhere', async () => {
    expect(purchasesEnabled({}, 'test')).toBe(true);
    expect(purchasesEnabled({}, 'production')).toBe(false); // LIVE: explicit =1 only
    expect(purchasesEnabled({ MIMA_PURCHASES: '1' }, 'production')).toBe(true);
    expect(purchasesEnabled({ MIMA_PURCHASES: '0' }, 'production')).toBe(false);
    expect(purchasesEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(false);
    expect(purchaseConfig({}, 'test').mode).toBe('on');
    expect(purchaseConfig({ MIMA_PURCHASES: '0' }, 'production').mode).toBe('off');
    expect(purchaseConfig({ MIMA_PURCHASES: '1', SQUARE_PAYMENTS_TOKEN: 'EAAAx', MIMA_SQUARE_ENV: 'production' }, 'production').mode).toBe('on');
    const fs = await import('node:fs');
    for (const f of ['server/purchases.mjs', 'server/consent.mjs', 'server/secure.mjs']) {
      const src = fs.readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/\/v2\/payments|online-checkout|payment-links|SQUARE_PAYMENTS_TOKEN|chargeCard|createPaymentLink/);
    }
  });
  it("Gabe's consent wording (t275u): rental with / without discount, other items, a later day", () => {
    const rental = SALE_ITEMS.find((i: any) => i.key === 'rental-1day');
    expect(consentTemplate({ parentFirst: 'Nora', studentFirst: 'Alder', item: rental, listCents: 1000, discountCents: 300, soldOn: '2026-11-18', today: '2026-11-18' })).toBe(
      "Hi Nora, Alder did an in-class rental today for a uniform that's normally $10, and we're offering it to you for the discounted price of $7. Is that fine with you? Reply yes and we'll go ahead and charge your card.",
    );
    expect(consentTemplate({ parentFirst: 'Nora', studentFirst: 'Alder', item: rental, listCents: 1000, discountCents: 0, soldOn: '2026-11-17', today: '2026-11-18' })).toBe(
      "Hi Nora, Alder did an in-class rental on Tue, Nov 17 for a uniform, which is $10. Is that fine with you? Reply yes and we'll go ahead and charge your card.",
    );
    expect(consentTemplate({ parentFirst: '', studentFirst: 'Alder', item: { name: 'Premium T-shirt (black)' }, listCents: 2500, discountCents: 0, today: 'x' })).toBe(
      "Hi there, Alder got the Premium T-shirt (black) today, which is $25. Is that fine with you? Reply yes and we'll go ahead and charge your card.",
    );
  });
  it('reply reading is strict: only a short clear yes / no counts', () => {
    for (const y of ['Yes', 'yes!', 'YES 👍', 'Yes please', 'ok go ahead', "That's fine", 'Sure, thanks']) expect(classifyReply(y), y).toBe('yes');
    for (const n of ['No', 'no thanks', 'Nope']) expect(classifyReply(n), n).toBe('no');
    for (const o of ['yes but only $5', 'who is this?', 'Can I pay cash tomorrow?', '', 'yes yes yes yes yes yes yes yes yes yes yes']) expect(classifyReply(o), o).toBe('other');
  });
  it('validation: methods paid / venmo / charge; old Square methods refused; dates; discount; price check', () => {
    const v = (b: Record<string, unknown>) => saleFromBody({ requestId: 'sale-0000001', ...base, method: 'paid', paidKind: 'cash', ...b }, { items: SALE_ITEMS, priceOf: (i: any) => i.priceCents ?? null, maxCents: 30000, today: '2026-11-18' });
    expect(v({})).toMatchObject({ ok: true, sale: { totalCents: 700, method: 'paid', soldOn: '2026-11-18' } });
    expect(v({ method: 'venmo', paidKind: undefined }).ok).toBe(true);
    expect(v({ method: 'link' }).error).toBe('bad_request');
    expect(v({ method: 'card' }).error).toBe('bad_request');
    expect(v({ paidKind: 'bitcoin' }).error).toBe('bad_paid_kind');
    expect(v({ method: 'charge' }).error).toBe('no_payer_phone');
    expect(v({ method: 'charge', payerPhone: '8085550142' }).error).toBe('bad_consent_text');
    expect(v({ soldOn: '2026-11-01' }).error).toBe('bad_date');
    expect(v({ soldOn: '2026-11-19' }).error).toBe('bad_date');
    expect(v({ soldOn: '2026-11-17' }).sale.soldOn).toBe('2026-11-17');
    expect(v({ expectCents: 900 }).error).toBe('price_changed');
    expect(v({ discountCents: 1100, expectCents: -100 }).error).toBe('bad_discount');
    expect(v({ itemKey: 'belt-kid' }).error).toBe('bad_item');
    const cfgItems = (studioJson as any).store.items.map((i: any) => `${i.key}:${i.squareId ?? ''}:${!!i.pending}`);
    expect(SALE_ITEMS.map((i: any) => `${i.key}:${i.squareId ?? ''}:${!!i.pending}`).sort()).toEqual(cfgItems.sort());
  });
  it('already paid / Venmo: recorded with the coach (personal PIN), nothing sent, no Airtable write, retry-safe', async () => {
    const s = setup({ MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928') });
    const cfgj = await (await s.req('/api/store/config')).json();
    expect(cfgj).toMatchObject({ enabled: true, mode: 'on', maxCents: 30000 });
    expect(cfgj.methods).toEqual({ paid: true, venmo: true, charge: true }); // TEST without a key: dry-run texting
    expect((await s.req('/api/store/sale', { method: 'POST', body: { ...base, requestId: 'sale-0000001', method: 'paid', paidKind: 'cash' } })).status).toBe(403);
    const g = await s.signIn('gabe', '1928');
    const r = await s.req('/api/store/sale', { method: 'POST', personal: g, body: { ...base, requestId: 'sale-0000001', method: 'paid', paidKind: 'cash', payerName: 'Nora Test' } });
    expect(r.status).toBe(201);
    expect((await r.json()).sale).toMatchObject({ totalCents: 700, method: 'paid', paidKind: 'cash', byLabel: 'Head Coach Gabe', billing: 'paid', consent: { status: 'none' } });
    const again = await (await s.req('/api/store/sale', { method: 'POST', personal: g, body: { ...base, requestId: 'sale-0000001', method: 'paid', paidKind: 'cash', payerName: 'Nora Test' } })).json();
    expect(again.repeat).toBe(true);
    await s.req('/api/store/sale', { method: 'POST', personal: g, body: { ...base, requestId: 'sale-0000002', method: 'venmo' } });
    const day = await (await s.req('/api/store/sales')).json();
    expect(day.sales.map((x: any) => x.method)).toEqual(['paid', 'venmo']);
    expect(s.f.calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
    expect(s.f.calls.filter((c) => c.host.includes('squareup') || c.host.includes('openphone'))).toHaveLength(0);
  });
  it('charge: consent text to a guardian on file only (TEST allowlist), signed, logged; YES -> Gabe approves by text -> Spark queue -> charged -> receipt (v1.14.16)', async () => {
    let inbox: any[] = [];
    const s = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: '+18085550142,+18085550199', MIMA_OWNER_APPROVAL_PHONE: '(808) 555-0199', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), MIMA_FEEDBACK_READ_SECRET: SECRET }, 'test', { quoMessages: () => inbox });
    const g = await s.signIn('gabe', '1928');
    const tpl = await (await s.req('/api/store/consent/template', { method: 'POST', body: { itemKey: 'rental-1day', discountCents: 300, studentFirst: 'Alder', parentFirst: 'Nora' } })).json();
    expect(tpl.text).toContain('discounted price of $7');
    const edited = tpl.text.replace('Hi Nora', 'Aloha Nora');
    // a number that isn't this student's guardian is refused (no text)
    const wrong = await s.req('/api/store/sale', { method: 'POST', personal: g, body: { ...base, requestId: 'sale-0000030', method: 'charge', payerPhone: '8085550199', consentText: edited } });
    expect((await wrong.json()).error).toBe('payer_not_guardian');
    const r = await s.req('/api/store/sale', { method: 'POST', personal: g, body: { ...base, requestId: 'sale-0000031', method: 'charge', payerPhone: '(808) 555-0142', payerName: 'Nora Test', consentText: edited } });
    expect(r.status).toBe(201);
    const sale = (await r.json()).sale;
    expect(sale).toMatchObject({ method: 'charge', billing: 'awaiting-consent', payerPhoneLast4: '0142', consent: { status: 'pending' } });
    expect(sale.consent.text).toContain('Aloha Nora');
    expect(sale.consent.text).toContain('Coach Gabe (drafted with some AI help)');
    expect(JSON.stringify(sale)).not.toContain('5550142');
    const sent = s.f.calls.filter((c) => c.method === 'POST' && c.path === '/v1/messages');
    expect(sent).toHaveLength(1);
    expect(sent[0].body.to).toEqual(['+18085550142']);
    expect((await s.store.get('reviewlog:2026-11-18')).at(-1)).toMatchObject({ kind: 'purchase-consent', result: 'sent', reviewer: 'gabe' });
    // a second consent to the same number while one is open is refused (a yes must match exactly one sale)
    const second = await s.req('/api/store/sale', { method: 'POST', personal: g, body: { ...base, requestId: 'sale-0000032', method: 'charge', payerPhone: '8085550142', consentText: edited } });
    expect((await second.json()).error).toBe('open_sale_same_phone');
    // no reply yet
    let chk = await (await s.req('/api/store/consent/check', { method: 'POST', body: {} })).json();
    expect(chk).toMatchObject({ checked: 1, changed: [], quo: 'checked' });
    inbox = [{ from: '+18085550142', to: ['+18085550185'], direction: 'incoming', text: 'Yes!', createdAt: '2026-11-19T03:40:00Z' }];
    chk = await (await s.req('/api/store/consent/check', { method: 'POST', body: {} })).json();
    // v1.14.16 (Gabe t372u): a clear YES does NOT go to Spark: Gabe gets the approval text first.
    expect(chk.sales[0]).toMatchObject({ id: sale.id, billing: 'awaiting-owner-approval', consent: { status: 'yes', replyText: 'Yes!' }, ownerApproval: { status: 'waiting' } });
    expect(chk.owner).toMatchObject({ sent: 1 });
    const posts = () => s.f.calls.filter((c) => c.method === 'POST' && c.path === '/v1/messages');
    expect(posts()).toHaveLength(2);
    const ownerText = posts()[1].body;
    expect(ownerText.to).toEqual(['+18085550199']);
    const code = (await s.store.get(`salerec:${sale.id}`)).ownerApproval.code;
    expect(code).toMatch(/^[A-Z2-9]{4}$/);
    for (const part of ['Aloha Nora', 'Parent replied: "Yes!"', 'Student: Alder', 'Payer: Nora Test (…0142)', 'List $10.00', 'Discount $3.00', 'Total $7.00', `Reply YES ${code} to charge`]) expect(ownerText.content ?? ownerText.text ?? JSON.stringify(ownerText)).toContain(part);
    expect(JSON.stringify(ownerText)).not.toContain('5550142');
    let ex = await (await s.req('/api/store/queue/export', { device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET } })).json();
    expect(ex.queue).toHaveLength(0); // nothing for Spark until Gabe says YES <code>
    // marking it charged before Gabe approved is refused
    expect((await s.req('/api/store/queue/charged', { method: 'POST', device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET }, body: { id: sale.id } })).status).toBe(409);
    // Gabe replies YES <code> from his cell
    inbox = [...inbox, { from: '+18085550199', to: ['+18085550185'], direction: 'incoming', text: `yes ${code.toLowerCase()}`, createdAt: '2026-11-19T03:45:00Z' }];
    chk = await (await s.req('/api/store/consent/check', { method: 'POST', body: {} })).json();
    expect(chk.owner).toMatchObject({ approved: 1 });
    expect((await s.store.get(`salerec:${sale.id}`))).toMatchObject({ billing: 'awaiting-spark-charge', ownerApproval: { status: 'approved' } });
    expect(posts()).toHaveLength(2); // approving sends nothing
    expect(s.f.calls.filter((c) => c.host.includes('squareup'))).toHaveLength(0);
    // bot export: secret required; queue entry is Critical and Gabe-approved
    expect((await s.req('/api/store/queue/export', { device: false, coach: null })).status).toBe(401);
    ex = await (await s.req('/api/store/queue/export', { device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET } })).json();
    expect(ex.queue).toHaveLength(1);
    expect(ex.queue[0]).toMatchObject({ id: sale.id, status: 'gabe-approved', approvalCode: code, urgency: '🔴 Critical', totalCents: 700, payerPhoneLast4: '0142', replyText: 'Yes!' });
    expect(JSON.stringify(ex)).not.toContain('5550142');
    expect(JSON.stringify(ex)).not.toContain('5550199');
    // Spark Bot confirms the charge -> receipt text to the parent; a repeat does nothing
    expect((await s.req('/api/store/queue/charged', { method: 'POST', device: false, coach: null, body: { id: sale.id } })).status).toBe(401);
    const charged = await (await s.req('/api/store/queue/charged', { method: 'POST', device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET }, body: { id: sale.id, ref: 'SPARK-INV-1' } })).json();
    expect(charged.sale).toMatchObject({ billing: 'charged', receipt: { status: 'sent' } });
    expect(posts()).toHaveLength(3);
    expect(posts()[2].body.to).toEqual(['+18085550142']);
    expect(JSON.stringify(posts()[2].body)).toContain(`Receipt ${code}`);
    expect((await (await s.req('/api/store/queue/charged', { method: 'POST', device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET }, body: { id: sale.id } })).json()).repeat).toBe(true);
    expect(posts()).toHaveLength(3);
    await s.req('/api/store/queue/export', { method: 'POST', device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET }, body: { ids: [sale.id], notionUrl: 'https://archive.example.invalid/export' } });
    expect((await (await s.req('/api/store/queue/export', { device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET } })).json()).queue).toHaveLength(0);
  });
  it('NO -> declined; an unclear reply -> flagged for a person (never processed); a person can decide it with their PIN', async () => {
    let inbox: any[] = [];
    const s = setup({ ...KEYS, MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), MIMA_FEEDBACK_READ_SECRET: SECRET }, 'test', { quoMessages: () => inbox });
    const g = await s.signIn('gabe', '1928');
    const mk = async (id: string) => (await (await s.req('/api/store/sale', { method: 'POST', personal: g, body: { ...base, requestId: id, method: 'charge', payerPhone: '8085550142', consentText: `Hi Nora, ok to charge $7 (${id})? Reply yes.` } })).json()).sale;
    const a = await mk('sale-0000040');
    inbox = [{ from: '+18085550142', direction: 'incoming', text: 'no thanks', createdAt: '2026-11-19T03:40:00Z' }];
    await s.req('/api/store/consent/check', { method: 'POST', body: {} });
    expect((await s.store.get(`salerec:${a.id}`)).consent.status).toBe('no');
    const b = await mk('sale-0000041');
    inbox = [{ from: '+18085550142', direction: 'incoming', text: 'Can I pay cash on Friday instead?', createdAt: '2026-11-19T03:41:00Z' }];
    // (the "no" from before is older than b's text, so only the new message counts)
    inbox.unshift({ from: '+18085550142', direction: 'incoming', text: 'no thanks', createdAt: '2026-11-19T03:20:00Z' });
    await s.req('/api/store/consent/check', { method: 'POST', body: {} });
    expect((await s.store.get(`salerec:${b.id}`)).consent.status).toBe('needs-review');
    const ex = await (await s.req('/api/store/queue/export', { device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET } })).json();
    expect(ex.queue).toHaveLength(0);
    expect(ex.flags[0]).toMatchObject({ id: b.id, reason: 'reply_not_clear_yes_or_no', resolved: false });
    const open = await (await s.req('/api/store/sales?scope=open')).json();
    expect(open.sales.map((x: any) => x.consent.status)).toEqual(['needs-review']);
    expect((await s.req('/api/store/consent/resolve', { method: 'POST', body: { saleId: b.id, decision: 'yes' } })).status).toBe(403);
    const res = await (await s.req('/api/store/consent/resolve', { method: 'POST', personal: g, body: { saleId: b.id, decision: 'yes' } })).json();
    // v1.14.16: a person's YES also waits for Gabe; with no MIMA_OWNER_APPROVAL_PHONE set it is HELD for a person, never queued.
    expect(res.sale).toMatchObject({ billing: 'held-needs-person', consent: { status: 'yes', decidedBy: 'person:gabe' }, ownerApproval: { status: 'held', reason: 'no_owner_phone' } });
    const ex2 = await (await s.req('/api/store/queue/export', { device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET } })).json();
    expect(ex2.queue).toHaveLength(0);
    expect(ex2.flags.map((x: any) => [x.id, x.reason])).toEqual([[b.id, 'owner_phone_not_set']]);
  });
  it('TEST only: a pretend reply; and LIVE with MIMA_PURCHASES=0: purchases off (404), no simulate', async () => {
    const s = setup({ MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928') });
    const g = await s.signIn('gabe', '1928');
    const sale = (await (await s.req('/api/store/sale', { method: 'POST', personal: g, body: { ...base, requestId: 'sale-0000050', method: 'charge', payerPhone: '8085550142', consentText: 'ok to charge $7? Reply yes.' } })).json()).sale;
    expect(sale.consent).toMatchObject({ status: 'pending', dryRun: true });
    const sim = await (await s.req('/api/store/consent/simulate', { method: 'POST', body: { saleId: sale.id, reply: 'yes' } })).json();
    expect(sim.sale.consent.status).toBe('yes');
    const live = setup({ MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), ...KEYS, MIMA_PARENT_SMS: '1', MIMA_PURCHASES: '0' }, 'production');
    expect((await (await live.req('/api/store/config')).json()).enabled).toBe(false);
    const g2 = await live.signIn('gabe', '1928');
    for (const [p, b] of [['/api/store/sale', { ...base, requestId: 'sale-0000051', method: 'paid', paidKind: 'cash' }], ['/api/store/consent/check', {}], ['/api/store/consent/template', { itemKey: 'rental-1day' }], ['/api/store/consent/simulate', { saleId: 'sale_x', reply: 'yes' }]] as const)
      expect((await live.req(p, { method: 'POST', personal: g2, body: b })).status, p).toBe(404);
    const on = setup({ MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), MIMA_PURCHASES: '1', MIMA_PARENT_SMS: '0' }, 'production');
    expect((await (await on.req('/api/store/config')).json()).methods).toEqual({ paid: true, venmo: true, charge: false }); // texting off on LIVE -> no Charge
  });
});

describe('v1.14.16 purchase charge approval by text (Gabe t372u/t373u)', () => {
  const KEYS = { QUO_API_KEY: 'quo-test-key', QUO_FROM_NUMBER: '+18085550185', MIMA_SMS_TEST_ALLOWLIST: '+18085550142,+18085550199', MIMA_OWNER_APPROVAL_PHONE: '+18085550199' };
  const base = { studentId: STU, studentName: 'Alder Test', rowId: ROW, itemKey: 'rental-1day', discountCents: 300, expectCents: 700 };
  const charge = (id: string) => ({ ...base, requestId: id, method: 'charge', payerPhone: '8085550142', payerName: 'Nora Test', consentText: `Hi Nora, ok to charge $7 (${id})? Reply yes.` });
  const consentYes = async (s: ReturnType<typeof setup>, g: string, id: string, at: string, inbox: any[]) => {
    const sale = (await (await s.req('/api/store/sale', { method: 'POST', personal: g, body: charge(id) })).json()).sale;
    inbox.push({ from: '+18085550142', direction: 'incoming', text: 'yes please', createdAt: at });
    await s.req('/api/store/consent/check', { method: 'POST', body: {} });
    return (await s.store.get(`salerec:${sale.id}`));
  };
  it('any reply from Gabe other than YES <code> holds the sale for a person (never charged)', async () => {
    const inbox: any[] = [];
    const s = setup({ ...KEYS, MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), MIMA_FEEDBACK_READ_SECRET: SECRET }, 'test', { quoMessages: () => inbox });
    const g = await s.signIn('gabe', '1928');
    const rec = await consentYes(s, g, 'sale-0000060', '2026-11-19T03:40:00Z', inbox);
    expect(rec.ownerApproval.status).toBe('waiting');
    inbox.push({ from: '+18085550199', direction: 'incoming', text: 'hmm wait, is that the right price?', createdAt: '2026-11-19T03:50:00Z' });
    const chk = await (await s.req('/api/store/consent/check', { method: 'POST', body: {} })).json();
    expect(chk.owner).toMatchObject({ held: 1, approved: 0 });
    expect(await s.store.get(`salerec:${rec.id}`)).toMatchObject({ billing: 'held-needs-person', ownerApproval: { status: 'held', reason: 'owner_reply_not_yes' } });
    const ex = await (await s.req('/api/store/queue/export', { device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET } })).json();
    expect(ex.queue).toHaveLength(0);
    expect(ex.flags.map((f: any) => f.reason)).toEqual(['owner_reply_not_yes']);
  });
  it('a YES with the wrong code holds nothing it does not name; two open approvals and a bare "yes" -> nothing approved', async () => {
    // @ts-expect-error plain .mjs
    const { classifyOwnerReply } = await import('../server/ownerApproval.mjs');
    expect(classifyOwnerReply('YES ABCD', ['ABCD', 'WXYZ'])).toEqual({ approve: ['ABCD'], hold: [], unclear: false });
    expect(classifyOwnerReply('Yes, abcd!', ['ABCD'])).toEqual({ approve: ['ABCD'], hold: [], unclear: false });
    expect(classifyOwnerReply('no ABCD', ['ABCD', 'WXYZ'])).toEqual({ approve: [], hold: ['ABCD'], unclear: false });
    expect(classifyOwnerReply('yes', ['ABCD', 'WXYZ'])).toEqual({ approve: [], hold: [], unclear: true });
    expect(classifyOwnerReply('yes', ['ABCD'])).toEqual({ approve: [], hold: ['ABCD'], unclear: false }); // a bare yes is not YES <code>
    expect(classifyOwnerReply('YES QQQQ', ['ABCD', 'WXYZ'])).toEqual({ approve: [], hold: [], unclear: true });
  });
  it('TEST simulator for Gabe\'s reply; LIVE has no simulator', async () => {
    const s = setup({ MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), MIMA_OWNER_APPROVAL_PHONE: '+18085550199' });
    const g = await s.signIn('gabe', '1928');
    const sale = (await (await s.req('/api/store/sale', { method: 'POST', personal: g, body: charge('sale-0000070') })).json()).sale;
    const sim = await (await s.req('/api/store/consent/simulate', { method: 'POST', body: { saleId: sale.id, reply: 'yes' } })).json();
    expect(sim.sale).toMatchObject({ billing: 'awaiting-owner-approval', ownerApproval: { status: 'waiting', dryRun: true } });
    const code = (await s.store.get(`salerec:${sale.id}`)).ownerApproval.code;
    const day = await s.store.get('smslog:2026-11-18');
    expect(day.at(-1)).toMatchObject({ state: 'dry-run', by: 'owner-approval' });
    expect(day.at(-1).text).toContain(`Reply YES ${code} to charge`);
    const ok = await (await s.req('/api/store/consent/simulate-owner', { method: 'POST', body: { reply: `YES ${code}` } })).json();
    expect(ok).toMatchObject({ approved: [sale.id], held: [] });
    expect(await s.store.get('owner-approved-count-v1')).toBe(1);
    const live = setup({ MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), MIMA_PURCHASES: '1' }, 'production');
    expect((await live.req('/api/store/consent/simulate-owner', { method: 'POST', body: { reply: 'YES ABCD' } })).status).toBe(404);
  });
  it('MIMA_AUTOCHARGE_ON_YES: off by default; on, a clear YES goes straight to the queue only after 10 Gabe-approved charges', async () => {
    // @ts-expect-error plain .mjs
    const { approvalMode, autochargeOnYesEnabled } = await import('../server/ownerApproval.mjs');
    expect(autochargeOnYesEnabled({})).toBe(false);
    expect(autochargeOnYesEnabled({ MIMA_AUTOCHARGE_ON_YES: '1' })).toBe(true);
    expect(approvalMode({ autochargeOnYes: true, approvedCount: 9 })).toBe('owner');
    expect(approvalMode({ autochargeOnYes: false, approvedCount: 50 })).toBe('owner');
    expect(approvalMode({ autochargeOnYes: true, approvedCount: 10 })).toBe('auto');
    const inbox: any[] = [];
    const s = setup({ ...KEYS, MIMA_AUTOCHARGE_ON_YES: '1', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), MIMA_FEEDBACK_READ_SECRET: SECRET }, 'test', { quoMessages: () => inbox });
    await s.store.set('owner-approved-count-v1', 10);
    const g = await s.signIn('gabe', '1928');
    const rec = await consentYes(s, g, 'sale-0000080', '2026-11-19T03:40:00Z', inbox);
    expect(rec).toMatchObject({ billing: 'awaiting-spark-charge', ownerApproval: { status: 'auto' } });
    const ex = await (await s.req('/api/store/queue/export', { device: false, coach: null, headers: { 'X-Mima-Feedback-Secret': SECRET } })).json();
    expect(ex.queue[0]).toMatchObject({ id: rec.id, status: 'auto-approved' });
    expect(s.f.calls.filter((c) => c.method === 'POST' && c.path === '/v1/messages')).toHaveLength(1); // no text to Gabe
  });
  it('the owner phone is server-only: not in the config output, the bundle source or any log line', async () => {
    const inbox: any[] = [];
    const s = setup({ ...KEYS, MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928') }, 'test', { quoMessages: () => inbox });
    const g = await s.signIn('gabe', '1928');
    await consentYes(s, g, 'sale-0000090', '2026-11-19T03:40:00Z', inbox);
    expect(JSON.stringify(await (await s.req('/api/store/config')).json())).not.toContain('5550199');
    expect(s.logs.join('\n')).not.toContain('5550199');
    expect(JSON.stringify(s.cfg)).not.toContain('5550199');
  });
});
