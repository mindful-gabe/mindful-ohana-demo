import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig, publicConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture, FIXTURE_CLASSES } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { createEmailAuth, createMockEmailSender, memoryCodeStore } from '../../server/family/emailAuth.mjs';
// @ts-expect-error plain .mjs server module
import { buildFamilyWeek, reachFor } from '../../server/family/home.mjs';

// Phase 7: family home "This week" + "How we reach you". Read-only, own family only, flag off by default.
const SECRET = 'h'.repeat(48);
const NOW = Date.parse('2026-11-18T18:30:00Z'); // Wed 8:30 AM HST
const rid = (s: string) => ('recDemo' + s + 'X'.repeat(10)).slice(0, 17);
const cls = (code: string) => FIXTURE_CLASSES.find((c: { code: string }) => c.code === code).id;
const byId = new Map(FIXTURE_CLASSES.map((c: { id: string }) => [c.id, c]));

function setup(env: Record<string, string> = { FAMILY_FLAG_FAMILY_HOME: '1' }) {
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_FLAG_REQUESTS: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_EMAIL_PROVIDER: 'mock', ...env });
  const mail = createMockEmailSender();
  const email = createEmailAuth(cfg, { store: memoryCodeStore(), siteUrl: 'https://family.test', mockSender: mail, now: () => NOW });
  const logs: string[] = [];
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests: memoryRequestStore(), email, now: () => NOW, log: (s: string) => logs.push(s) });
  const jar: Record<string, string> = {};
  let n = 1;
  async function call(method: string, path: string, body?: unknown, who = '') {
    const res = await h(new Request(`https://family.test${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }), { ip: `203.0.113.${n++ % 250}` });
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }
  const phone = async (who: string, p: string) => (await call('POST', '/family-api/auth/phone/start', { phone: p }, who), call('POST', '/family-api/auth/phone/verify', { phone: p, code: '246810' }, who));
  async function emailIn(who: string, addr: string) {
    await call('POST', '/family-api/auth/email/start', { email: addr }, who);
    const code = /\b(\d{6})\b/.exec(mail.outbox.filter((m: any) => m.to === addr).at(-1)!.subject)![1];
    return call('POST', '/family-api/auth/email/verify', { email: addr, code }, who);
  }
  return { cfg, call, phone, emailIn, logs };
}

describe('Phase 7: buildFamilyWeek', () => {
  const kid = (over: Record<string, unknown> = {}) => ({ id: 'k1', firstName: 'Mia', enrollments: [{ id: 'e1', classId: cls('ID_05'), status: 'Enrolled!' }], history: [], ...over });
  it('lists 7 days from today, with each regular class on its weekday', () => {
    const w = buildFamilyWeek({ children: [kid()], classesById: byId, today: '2026-11-18' });
    expect(w.days).toHaveLength(7);
    expect(w.days[0]).toMatchObject({ date: '2026-11-18', day: 'Wed', today: true, items: [] });
    const tue = w.days.find((d: any) => d.date === '2026-11-24');
    expect(tue.items).toEqual([{ childId: 'k1', firstName: 'Mia', classId: cls('ID_05'), title: 'Samurai Squad', time: '4pm', kind: 'regular', state: 'scheduled' }]);
    expect(w.days.flatMap((d: any) => d.items)).toHaveLength(1);
  });
  it('marks reported absences, pauses, attendance, make-ups and trials; ignores withdrawn/declined requests', () => {
    const reqs = [
      { type: 'absence', status: 'new', studentId: 'k1', payload: { date: '2026-11-24', classId: cls('ID_05') } },
      { type: 'makeup', status: 'new', studentId: 'k1', payload: { date: '2026-11-19', classId: cls('ID_11') } },
      { type: 'makeup', status: 'done', studentId: 'k1', payload: { date: '2026-11-23', classId: cls('ID_02') } },
      { type: 'makeup', status: 'withdrawn', studentId: 'k1', payload: { date: '2026-11-20', classId: cls('ID_11') } },
      { type: 'trial', status: 'declined', studentId: null, payload: { date: '2026-11-19', classId: cls('ID_11'), firstName: 'Nope' } },
      { type: 'trial', status: 'new', studentId: null, payload: { date: '2026-11-23', classId: cls('ID_01'), firstName: 'Lani' } },
    ];
    const w = buildFamilyWeek({ children: [kid()], classesById: byId, requests: reqs, today: '2026-11-18' });
    const at = (d: string) => w.days.find((x: any) => x.date === d).items.map((i: any) => `${i.kind}:${i.firstName}:${i.state}`);
    expect(at('2026-11-24')).toEqual(['regular:Mia:absence']);
    expect(at('2026-11-19')).toEqual(['makeup:Mia:requested']);
    expect(at('2026-11-23')).toEqual(['trial:Lani:requested', 'makeup:Mia:confirmed']); // 3:10pm before 4pm
    expect(at('2026-11-20')).toEqual([]);
    const paused = buildFamilyWeek({ children: [kid({ enrollments: [{ id: 'e1', classId: cls('ID_05'), status: 'Enrolled!', pauseStart: '2026-11-20', pauseEnd: null }] })], classesById: byId, today: '2026-11-18' });
    expect(paused.days[6].items[0].state).toBe('paused');
    const seen = buildFamilyWeek({ children: [kid({ enrollments: [{ id: 'e1', classId: cls('ID_08'), status: 'Enrolled!' }], history: [{ date: '2026-11-18', classId: cls('ID_08'), present: true }] })], classesById: byId, today: '2026-11-18' });
    expect(seen.days[0].items[0].state).toBe('present');
    const gone = buildFamilyWeek({ children: [kid({ enrollments: [{ id: 'e1', classId: cls('ID_05'), status: 'Cancelled' }] })], classesById: byId, today: '2026-11-18' });
    expect(gone.days.flatMap((d: any) => d.items)).toEqual([]);
  });
});

describe('Phase 7: reachFor', () => {
  it('email-only when there is no phone; masks everything (phones last 4 digits only)', () => {
    expect(reachFor([{ phone: null, email: 'mele.tutu@example.com' }])).toEqual({ channel: 'email', phone: null, email: 'm•••@example.com' });
    expect(reachFor([{ phone: '(808) 555-0142', email: 'leilani.demo@example.com' }])).toEqual({ channel: 'text', phone: '(•••) •••-0142', email: 'l•••@example.com' });
    expect(reachFor([])).toEqual({ channel: 'none', phone: null, email: null });
  });
});

describe('Phase 7: GET /family-api/home', () => {
  it('is off by default (404) and the flag is in the public config', async () => {
    const s = setup({});
    expect(publicConfig(s.cfg).flags.familyHome).toBe(false);
    await s.phone('l', '8085550142');
    expect((await s.call('GET', '/family-api/home', undefined, 'l')).status).toBe(404);
  });
  it('needs a session', async () => {
    const s = setup();
    expect((await s.call('GET', '/family-api/home')).status).toBe(401);
  });
  it("shows only this family's kids and requests, and reflects a reported absence", async () => {
    const s = setup();
    await s.phone('l', '8085550142');
    await s.phone('n', '8085550199');
    const r = await s.call('POST', '/family-api/requests', { type: 'absence', studentId: rid('STUmia'), payload: { date: '2026-11-24', classId: cls('ID_05'), reason: 'sick' } }, 'l');
    expect(r.status).toBe(201);
    const h = await s.call('GET', '/family-api/home', undefined, 'l');
    expect(h.status).toBe(200);
    expect(h.body.reach).toEqual({ channel: 'text', phone: '(•••) •••-0142', email: 'l•••@example.com' });
    const items = h.body.week.days.flatMap((d: any) => d.items.map((i: any) => ({ ...i, date: d.date })));
    expect(items.map((i: any) => `${i.date} ${i.firstName} ${i.state}`)).toEqual(['2026-11-18 Kai scheduled', '2026-11-19 Kai scheduled', '2026-11-24 Mia absence']);
    const other = await s.call('GET', '/family-api/home', undefined, 'n');
    const names = new Set(other.body.week.days.flatMap((d: any) => d.items.map((i: any) => i.firstName)));
    expect([...names]).toEqual(['Noa']);
    expect(JSON.stringify(other.body)).not.toContain('absence');
  });
  it('an email-only guardian (no mobile) is told replies come by email; no full address or phone leaves the server, none is logged', async () => {
    const s = setup();
    const v = await s.emailIn('m', 'mele.tutu@example.com');
    expect(v.body.ok).toBe(true);
    const h = await s.call('GET', '/family-api/home', undefined, 'm');
    expect(h.body.reach).toEqual({ channel: 'email', phone: null, email: 'm•••@example.com' });
    expect(JSON.stringify(h.body)).not.toMatch(/mele\.tutu|555-0/);
    expect(h.body.week.days[1].items).toEqual([expect.objectContaining({ firstName: 'Ema', time: '4pm', state: 'scheduled' })]);
    expect(s.logs.join('\n')).not.toMatch(/Mele|Ema|mele\.tutu|example\.com/);
  });
});
