// v1.14: server side of the end-of-day review. READ only: a fake Airtable client and a fake
// Quo/Anthropic fetch. Made-up names, phones and record ids. Checks that nothing is written and message bodies never reach the log.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { familySignal, redactContact } from '../server/absence.mjs';
// @ts-expect-error plain .mjs
import { closuresFromEvents, closuresIcsUrl, parseIcs } from '../server/closures.mjs';
// @ts-expect-error plain .mjs
import { buildAskContext } from '../server/aiAsk.mjs';

const NOW = Date.parse('2026-11-19T04:00:00Z'); // 6 PM HST Wed 18 Nov
const ROW = 'recDemowgZKMxFGqx';
const STU = 'recDemoJNqfRjGjxe';
const ENR = 'recDemokAhrJDAKad';
const CLS = 'recDemoRPnpXSMdHx';
const F = { date: 'fldDemoGnUMhzyagw', student: 'fldDemoNGvSZjUkeG', detail: 'fldDemorSfWeITcDx', classLink: 'fldDemovHFTpZsbKZ', enrollment: 'fldDemokhjzjzRaPH' };

function setup(extra: Record<string, string> = {}, opts: { family?: string; makeup?: boolean } = {}) {
  const env = { AIRTABLE_PAT: 'patFAKEv114.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', ...extra };
  const cfg = loadSecureConfig(env);
  const writes: string[] = [];
  const client = {
    fields: { student: F.student, enrollment: F.enrollment, date: F.date },
    getRecord: async (id: string) => ({ id, fields: { [F.date]: '2026-11-18', [F.student]: [STU], [F.enrollment]: [ENR], fldDemoGjgsXRgsSf: '' } }),
    guardiansOfStudent: async () => ({ guardians: [{ name: 'Bill Sample', phone: '(808) 555-0111', primary: false }, { name: 'Dana Sample', phone: '(808) 555-0112', primary: true }], pronoun: 'she', studentName: 'Maven Sample' }),
    upcomingStudentRows: async (fragment: string, from: string, to: string) => {
      expect(fragment).toBe('Maven Sample');
      expect(from).toBe('2026-11-19');
      expect(to).toBe('2026-12-02');
      return {
        complete: true,
        records: [
          { id: 'recUPa', fields: { [F.date]: '2026-11-19', [F.student]: [STU], [F.detail]: opts.makeup ? 'Make Up' : 'Regular', [F.classLink]: [CLS] } },
          { id: 'recUPb', fields: { [F.date]: '2026-11-25', [F.student]: [STU], [F.detail]: 'Regular', [F.classLink]: [CLS] } },
          { id: 'recUPc', fields: { [F.date]: '2026-11-25', [F.student]: ['recDemoYHqFwWFSiI'], [F.detail]: 'Make Up', [F.classLink]: [CLS] } },
        ],
      };
    },
    classInfo: async () => new Map([[CLS, { name: 'ID_05 - Thu 4pm - Samurai Squad', simpleName: '#05_Thu_4pm' }]]),
    enrollmentRecords: async () => [{ id: ENR, fields: { fldDemoqJSITiVjfF: 'Enrolled!' } }],
    studentRecord: async () => ({ id: STU, fields: { fldDemoLlvEhlIoaE: 'Loves sparring. Mom: (808) 555-0112' } }),
    attendanceRow: async () => {
      throw new Error('not in this fake');
    },
  };
  const calls: string[] = [];
  const bodies: string[] = [];
  const fetchImpl = async (url: string, init: { method: string; body?: string }) => {
    calls.push(`${init.method} ${url}`);
    if (init.method !== 'GET' && !url.startsWith('https://api.anthropic.com/')) writes.push(url);
    if (url.endsWith('/v1/phone-numbers')) return new Response(JSON.stringify({ data: [{ id: 'PNstudio', number: '+18085550185' }] }), { status: 200 });
    if (url.startsWith('https://api.anthropic.com/')) {
      bodies.push(init.body || '');
      return new Response(JSON.stringify({ content: [{ type: 'text', text: 'Maven last came on Nov 11. Her family wrote that she is taking a break.' }] }), { status: 200 });
    }
    const who = new URL(url).searchParams.get('participants');
    const msgs = who === '+18085550112' && opts.family ? [{ text: opts.family, direction: 'incoming', from: who, to: ['+18085550185'], createdAt: '2026-11-12T19:00:00Z' }, { text: 'Thanks for letting us know!', direction: 'outgoing', from: '+18085550185', to: [who], createdAt: '2026-11-12T20:00:00Z' }] : [];
    return new Response(JSON.stringify({ data: msgs }), { status: 200 });
  };
  const logs: string[] = [];
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW, fetchImpl, log: (l: string) => logs.push(l) });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const req = (path: string, method = 'GET', body?: unknown, withCoach = true) =>
    h(new Request(`http://x.test${path}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { Origin: 'http://x.test', Authorization: `Bearer ${device}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(withCoach ? { 'X-Coach-Token': coach } : {}) } }), { ip: '1.1.1.1' });
  return { req, calls, writes, logs, bodies };
}
const QUO = { QUO_API_KEY: 'k', QUO_FROM_NUMBER: '+18085550185', MIMA_SMS_TEST_ALLOWLIST: '+18085550100' };

describe('A1/A4/A5/A6 /api/absence/check', () => {
  it('primary guardian flag, next class days, enrollment status; no Quo key -> no messages read', async () => {
    const s = setup();
    const { results } = await (await s.req('/api/absence/check', 'POST', { rowIds: [ROW] })).json();
    const r = results[0];
    expect(r.guardians.map((g: { name: string; primary: boolean }) => [g.name, g.primary])).toEqual([['Bill Sample', false], ['Dana Sample', true]]);
    expect(r.primaryOnFile).toBe(true);
    expect(r.weekdays).toEqual([3, 4]); // missed Wed + the Thu class next week
    expect(r.upcoming).toEqual([{ date: '2026-11-19', classLabel: 'Thu 4pm Samurai Squad', makeup: false }, { date: '2026-11-25', classLabel: 'Thu 4pm Samurai Squad', makeup: false }]);
    expect(r.makeup).toBeNull();
    expect(r.enrollmentStatus).toBe('Enrolled!');
    expect(r.quo).toBe('no_key');
    expect(s.calls).toHaveLength(0);
  });
  it('a make-up booked after the miss comes back as makeup (only the exact student)', async () => {
    const { results } = await (await setup({}, { makeup: true }).req('/api/absence/check', 'POST', { rowIds: [ROW] })).json();
    expect(results[0].makeup).toEqual({ date: '2026-11-19', classLabel: 'Thu 4pm Samurai Squad' });
  });
  it('family said "taking a break" (30 days of Quo): family signal + the last messages, phones removed, nothing written, nothing logged', async () => {
    const s = setup(QUO, { family: 'Hi! Maven is taking a break from classes for a while. Call me at 808-555-0112.' });
    const { results } = await (await s.req('/api/absence/check', 'POST', { rowIds: [ROW] })).json();
    const r = results[0];
    expect(r.family).toMatchObject({ kind: 'break', date: '2026-11-12' });
    expect(r.family.snippet).toContain('[phone]');
    expect(r.recent[0]).toMatchObject({ direction: 'outgoing', date: '2026-11-12' });
    expect(r.recent[1].text).toBe('Hi! Maven is taking a break from classes for a while. Call me at [phone].');
    expect(JSON.stringify(results)).not.toMatch(/555-0112\b(?!.*primary)/);
    expect(s.writes).toEqual([]);
    expect(s.calls.some((c) => c.includes('createdAfter=2026-10-20'))).toBe(true); // 30 days back
    expect(s.logs.join('\n')).not.toMatch(/break|Maven/);
  });
  it('familySignal: break / pause / quitting, not negations or unrelated words', () => {
    expect(familySignal('She needs a break from karate')?.kind).toBe('break');
    expect(familySignal('Can we pause her membership for December?')?.kind).toBe('break');
    expect(familySignal("We're going to cancel his membership")?.kind).toBe('quit');
    expect(familySignal("She doesn't need a break")).toBeNull();
    expect(familySignal('Break a leg at the belt test!')).toBeNull();
    expect(redactContact('a@example.com or (808) 555-0100')).toBe('[email] or [phone]');
  });
});

describe('A4 /api/closures (website calendar, read only)', () => {
  it('only a https Google / Wix iCal url is used; not set -> not_configured', async () => {
    expect(closuresIcsUrl({ MIMA_CLOSURES_ICS_URL: 'https://calendar.google.com/calendar/ical/x/public/basic.ics' })).toContain('calendar.google.com');
    expect(closuresIcsUrl({ MIMA_CLOSURES_ICS_URL: 'http://calendar.google.com/x.ics' })).toBeNull();
    expect(closuresIcsUrl({ MIMA_CLOSURES_ICS_URL: 'https://evil.example/x.ics' })).toBeNull();
    const s = setup();
    expect(await (await s.req('/api/closures?from=2026-11-19&to=2026-12-31')).json()).toEqual({ status: 'not_configured', closures: [] });
    expect((await s.req('/api/closures?from=2026-11-19&to=2026-12-31', 'GET', undefined, false)).status).toBe(403);
    expect((await s.req('/api/closures?from=bad&to=2026-12-31')).status).toBe(400);
  });
  it('parses all-day closure events (multi-day expanded); ordinary events are ignored', () => {
    const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20261126', 'DTEND;VALUE=DATE:20261128', 'SUMMARY:Studio closed - Thanksgiving', 'END:VEVENT', 'BEGIN:VEVENT', 'DTSTART:20261121T190000Z', 'SUMMARY:Belt test', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const ev = parseIcs(ics);
    expect(ev).toHaveLength(2);
    expect(closuresFromEvents(ev, '2026-11-19', '2026-12-31')).toEqual([
      { date: '2026-11-26', title: 'Studio closed - Thanksgiving', source: 'calendar' },
      { date: '2026-11-27', title: 'Studio closed - Thanksgiving', source: 'calendar' },
    ]);
  });
});

describe('A8 /api/ai/ask (server builds the context; nothing is sent)', () => {
  it('no key -> 503; coach only; one question at a time', async () => {
    const s = setup();
    expect((await s.req('/api/ai/ask', 'POST', { rowId: ROW, question: 'When did she last come?' }, false)).status).toBe(403);
    const r = await s.req('/api/ai/ask', 'POST', { rowId: ROW, question: 'When did she last come?' });
    expect(r.status).toBe(503);
    expect((await r.json()).error).toBe('ai_not_configured');
    expect((await s.req('/api/ai/ask', 'POST', { rowId: ROW, question: 'x', text: 'y' })).status).toBe(400);
  });
  it('answers from notes + 30 days of messages with phones removed; the log has the question length only', async () => {
    const s = setup({ ...QUO, ANTHROPIC_API_KEY: 'sk-ant-fake' }, { family: 'Maven is taking a break. My cell is 808-555-0112, email dana@example.com' });
    const r = await s.req('/api/ai/ask', 'POST', { rowId: ROW, question: 'Any notes from the family?' });
    expect(r.status).toBe(200);
    expect((await r.json()).answer).toContain('taking a break');
    const sent = JSON.parse(s.bodies[0]);
    const content = sent.messages[0].content as string;
    expect(content).toContain('Any notes from the family?');
    expect(content).toContain('Enrollment status: Enrolled!');
    expect(content).toContain('Family: Maven is taking a break');
    expect(content).toContain('Notes about the student: Loves sparring.');
    expect(content).not.toMatch(/555-0112|dana@example\.com/);
    const line = s.logs.find((l) => l.includes('/api/ai/ask'))!;
    expect(line).toMatch(/qlen=26/);
    expect(line).not.toMatch(/notes|family|Maven/i);
    expect(s.writes).toEqual([]);
  });
  it('buildAskContext caps and redacts', () => {
    const c = buildAskContext({ view: { row: { studentName: 'X Sample' }, guardians: [{ name: 'Pat', relationship: 'Mom' }] }, notes: [{ label: 'n', text: 'call 808 555 0100' }], messages: [] });
    expect(c).toContain('Guardians: Pat (Mom)');
    expect(c).toContain('call [phone]');
  });
});
