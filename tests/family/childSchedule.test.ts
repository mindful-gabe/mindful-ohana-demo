// v1.14.114 (FAMILY_FLAG_CHILD_SCHEDULE: TEST on, LIVE off): one child's class schedule in Mindful Ohana. Read only; the child must
// belong to the signed-in family (403 otherwise); studio closures and pauses are shown; nothing is written or sent. Fixture families.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { buildChildSchedule } from '../../server/family/childSchedule.mjs';

const SECRET = 'c'.repeat(48);
const NOW = Date.parse('2026-11-25T18:30:00Z'); // Wed Nov 25, 2026 8:30 AM HST (Thanksgiving Thu Nov 26 is a built-in closure)
const TODAY = '2026-11-25';

function setup(env: Record<string, string> = {}) {
  const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: SECRET, ...env });
  const fixture = familyFixture(TODAY);
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(fixture), otp: createFakeOtp(), requests: memoryRequestStore(), now: () => NOW, log: () => {} });
  const jar: Record<string, string> = {};
  let seq = 1;
  async function call(method: string, path: string, body?: unknown, who = '') {
    const res = await h(new Request(`https://ohana.example.invalid${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }), { ip: `203.0.113.${(seq++ % 240) + 1}` });
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, body: ct.includes('application/json') ? await res.json() : await res.text() };
  }
  async function signInPhone(who: string, phone: string) {
    await call('POST', '/family-api/auth/phone/start', { phone }, who);
    return call('POST', '/family-api/auth/phone/verify', { phone, code: '246810' }, who);
  }
  return { cfg, call, signInPhone, fixture };
}

describe('FAMILY_FLAG_CHILD_SCHEDULE', () => {
  it('unset: on for TEST, off for production; explicit wins; MIMA_FLAG_DEFAULTS=0 turns the TEST default off', () => {
    const base = { FAMILY_SESSION_SECRET: SECRET, FAMILY_ENABLED: '1' };
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'test' }).flags.childSchedule).toBe(true);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'production', FAMILY_DIRECTORY: 'airtable', AIRTABLE_PAT: 'patFAKEchild.' + 'a'.repeat(64), AIRTABLE_BASE_ID: LIVE_BASE_ID }).flags.childSchedule).toBe(false);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'test', FAMILY_FLAG_CHILD_SCHEDULE: '0' }).flags.childSchedule).toBe(false);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'test', MIMA_FLAG_DEFAULTS: '0' }).flags.childSchedule).toBe(false);
  });
});

describe('GET /family-api/children/:id/schedule', () => {
  it('a parent sees their own child: weekly classes, the next 4 weeks, Thanksgiving shown as closed, a next class', async () => {
    const s = setup();
    await s.signInPhone('leilani', '808-555-0142');
    const me = await s.call('GET', '/family-api/me', undefined, 'leilani');
    const kid = me.body.children.find((c: { enrollments: unknown[] }) => c.enrollments.length > 0);
    const r = await s.call('GET', `/family-api/children/${kid.id}/schedule`, undefined, 'leilani');
    expect(r.status).toBe(200);
    expect(r.body.today).toBe(TODAY);
    expect(r.body.days).toBe(28);
    expect(r.body.weekly.length).toBeGreaterThan(0);
    for (const w of r.body.weekly) expect(w).toMatchObject({ classId: expect.any(String), title: expect.any(String) });
    expect(r.body.upcoming.find((d: { date: string }) => d.date === '2026-11-26')?.closure).toBeTruthy(); // Thanksgiving
    expect(r.body.upcoming.every((d: { date: string }) => d.date >= TODAY && d.date <= '2026-12-22')).toBe(true);
    if (r.body.next) expect(r.body.next.date >= TODAY).toBe(true);
    expect(JSON.stringify(r.body)).not.toMatch(/555|@|recDemoGRD/); // no contact details or guardian ids
  });
  it('another family\'s child: 403 before anything is read; signed out: 401; flag off: 404; read only', async () => {
    const s = setup();
    await s.signInPhone('leilani', '808-555-0142');
    await s.signInPhone('noa', '808-555-0199');
    const theirs = (await s.call('GET', '/family-api/me', undefined, 'noa')).body.children[0].id;
    expect((await s.call('GET', `/family-api/children/${theirs}/schedule`, undefined, 'leilani')).status).toBe(403);
    expect((await s.call('GET', `/family-api/children/${theirs}/schedule`)).status).toBe(401);
    expect((await s.call('POST', `/family-api/children/${theirs}/schedule`, {}, 'noa')).status).toBe(405);
    const off = setup({ FAMILY_FLAG_CHILD_SCHEDULE: '0' });
    await off.signInPhone('noa', '808-555-0199');
    const id = (await off.call('GET', '/family-api/me', undefined, 'noa')).body.children[0].id;
    expect((await off.call('GET', `/family-api/children/${id}/schedule`, undefined, 'noa')).status).toBe(404);
    expect(s.cfg.flags.childSchedule).toBe(true);
  });
});

describe('buildChildSchedule', () => {
  const classesById = new Map([
    ['c1', { id: 'c1', title: 'Samurai Squad', name: 'Tue 4pm Samurai Squad', day: 'Tue', time: '4pm' }],
    ['c2', { id: 'c2', title: 'Mini Ninjas', name: 'Thu 3:10pm Mini Ninjas', day: 'Thu', time: '3:10pm' }],
    ['c3', { id: 'c3', title: 'Teens', name: 'Wed 5pm Teens', day: 'Wed', time: '5pm' }],
  ]);
  it('weekly in day order; a pause shows; an ended or cancelled enrollment is left out; a future start is marked', () => {
    const child = { id: 's1', firstName: 'Kai', enrollments: [
      { id: 'e2', classId: 'c2', status: 'Active', pauseStart: '2026-12-01', pauseEnd: '2026-12-15' },
      { id: 'e1', classId: 'c1', status: 'Active' },
      { id: 'e3', classId: 'c3', status: 'Cancelled' },
      { id: 'e4', classId: 'c3', status: 'Active', lastDay: '2026-11-01' },
    ], history: [] };
    const out = buildChildSchedule({ child, classesById, today: TODAY });
    expect(out.weekly.map((w: { day: string }) => w.day)).toEqual(['Tue', 'Thu']);
    expect(out.weekly[1].pause).toEqual({ start: '2026-12-01', end: '2026-12-15' });
    const dec3 = out.upcoming.find((d: { date: string }) => d.date === '2026-12-03')!; // a Thursday inside the pause
    expect(dec3.items[0].state).toBe('paused');
    expect(out.next).toMatchObject({ date: '2026-11-26', title: 'Mini Ninjas' }); // no closures passed here
    const later = buildChildSchedule({ child: { ...child, enrollments: [{ id: 'e5', classId: 'c1', status: 'Active', firstDay: '2026-12-08' }] }, classesById, today: TODAY });
    expect(later.weekly[0].startsOn).toBe('2026-12-08');
    expect(later.upcoming[0].date).toBe('2026-12-08');
  });
  it('a closure replaces the classes that day', () => {
    const child = { id: 's1', firstName: 'Kai', enrollments: [{ id: 'e2', classId: 'c2', status: 'Active' }], history: [] };
    const out = buildChildSchedule({ child, classesById, closures: [{ date: '2026-11-26', title: 'Thanksgiving' }], today: TODAY });
    expect(out.upcoming[0]).toMatchObject({ date: '2026-11-26', closure: 'Thanksgiving', items: [] });
    expect(out.next?.date).toBe('2026-12-03');
  });
});
