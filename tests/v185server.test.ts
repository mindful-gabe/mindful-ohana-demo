// v1.8.5: absence check-ins, read only. Absence known from a note or an incoming Quo message (snippet
// only); nothing heard -> drafted on the iPad; no Quo key -> "not checked". Wording PROPOSED.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { absenceReason } from '../server/absence.mjs';
import { absenceText, classShortName, isCheckInAbsence } from '../src/domain/absenceTexts';

const NOW = Date.parse('2026-11-16T22:00:00Z');
const ROW_A = 'recDemoqXAghLRNSK';
const ROW_B = 'recDemoqzghfMNDEO';
const STU = 'recDemoJfpCkuDXxw';

function setup(extra: Record<string, string> = {}, notes = '', from = '+18085550142') {
  const env = { AIRTABLE_PAT: 'patFAKEunitTest185.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', ...extra };
  const cfg = loadSecureConfig(env);
  const client = {
    fields: {},
    getRecord: async (id: string) => ({ id, fields: { fldDemoNGvSZjUkeG: [STU], fldDemoGjgsXRgsSf: id === ROW_B ? notes : '' } }),
    guardiansOfStudent: async () => ({ guardians: [{ name: 'Nora Lee', phone: '(808) 555-0142' }], pronoun: 'she' }),
  };
  const calls: string[] = [];
  const fetchImpl = async (url: string, init: { method: string }) => {
    calls.push(`${init.method} ${url}`);
    if (url.endsWith('/v1/phone-numbers')) return new Response(JSON.stringify({ data: [{ id: 'PNstudio', number: '+18085550185' }] }), { status: 200 });
    return new Response(JSON.stringify({ data: [{ text: 'Hi coach, Mia is sick with a fever today, so she will not make it. Thanks!', direction: 'incoming', from, to: ['+18085550185'], createdAt: '2026-11-16T18:00:00Z' }] }), { status: 200 });
  };
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW, fetchImpl });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const post = (body: unknown, withCoach = true) =>
    h(new Request('http://x.test/api/absence/check', { method: 'POST', body: JSON.stringify(body), headers: { Origin: 'http://x.test', Authorization: `Bearer ${device}`, 'Content-Type': 'application/json', ...(withCoach ? { 'X-Coach-Token': coach } : {}) } }), { ip: '1.1.1.1' });
  return { post, calls };
}

describe('v1.8.5 absence check-ins (server, read only)', () => {
  it('no Quo key: correspondence not checked; an Airtable note can still mark it known', async () => {
    const { post, calls } = setup({}, 'Mom called: away on vacation until Monday');
    const r = await post({ rowIds: [ROW_A, ROW_B] });
    expect(r.status).toBe(200);
    const { results } = await r.json();
    expect(results[0]).toMatchObject({ rowId: ROW_A, quo: 'no_key', known: null, pronoun: 'she' });
    expect(results[1].known).toEqual({ snippet: 'Mom called: away on vacation until Monday', source: 'airtable' });
    expect(calls).toHaveLength(0);
  });

  it('with the Quo key: an incoming "sick" message marks it known; only a short snippet comes back; GET only', async () => {
    const { post, calls } = setup({ QUO_API_KEY: 'k', QUO_FROM_NUMBER: '+18085550185', MIMA_SMS_TEST_ALLOWLIST: '+18085550100' });
    const { results } = await (await post({ rowIds: [ROW_A] })).json();
    expect(results[0].quo).toBe('checked');
    expect(results[0].known.source).toBe('quo');
    expect(results[0].known.snippet.length).toBeLessThanOrEqual(141);
    expect(calls.every((c) => c.startsWith('GET https://api.openphone.com/v1/'))).toBe(true);
    expect(calls.some((c) => c.includes('participants=%2B18085550142'))).toBe(true);
  });

  it("another family's message is never used (Quo filter not trusted)", async () => {
    const { post } = setup({ QUO_API_KEY: 'k', QUO_FROM_NUMBER: '+18085550185', MIMA_SMS_TEST_ALLOWLIST: '+18085550100' }, '', '+18085550199');
    const { results } = await (await post({ rowIds: [ROW_A] })).json();
    expect(results[0].known).toBeNull();
    expect(results[0].quo).toBe('failed');
  });

  it('coach only, exactly { rowIds }', async () => {
    const { post } = setup();
    expect((await post({ rowIds: [ROW_A] }, false)).status).toBe(403);
    expect((await post({ rowIds: ['nope'] })).status).toBe(400);
    expect((await post({ rowIds: [ROW_A], extra: 1 })).status).toBe(400);
  });
});

describe('v1.8.5 absence check-in draft (PROPOSED wording)', () => {
  it('keywords are conservative', () => {
    expect(absenceReason('She has the flu')).toBe('She has the flu');
    expect(absenceReason("We're off-island this week")).not.toBeNull();
    expect(absenceReason('See you Monday!')).toBeNull();
    for (const t of ['Ill bring him at 4', 'doesnt want to miss class', 'not sick anymore', 'hurt her toe last month', 'cant come early']) expect(absenceReason(t)).toBeNull();
    expect(absenceReason('She is sick', { recent: false })).toBeNull(); // same-day reasons only count today/yesterday
    expect(absenceReason('On vacation next week', { recent: false })).not.toBeNull();
  });
  it('one child, pronoun from gender; siblings share one text', () => {
    expect(absenceText('Nora', [{ rowId: 'a', firstName: 'Mia', classLabel: 'Mon 3:10pm Mini Ninjas', pronoun: 'she' }])).toBe(
      'Aloha Nora, we missed Mia in the Mini Ninjas class today! Hope all is well. I hope to see her back on the mat soon.', // v1.14 (A2); GDB-25 wording
    );
    expect(absenceText('Nora', [{ rowId: 'a', firstName: 'Mia', classLabel: 'Mon 3:10pm Mini Ninjas', pronoun: null }])).toContain('I hope to see Mia back');
    expect(absenceText('Nora', [{ rowId: 'a', firstName: 'Mia', classLabel: 'x', pronoun: null }, { rowId: 'b', firstName: 'Leo', classLabel: 'y', pronoun: null }])).toContain('we missed Mia and Leo in class today');
    expect(classShortName('Thu 4pm Samurai Squad')).toBe('Samurai Squad');
  });
  it('only enrolled, not-present students (no trials, make-ups, paused or hidden rows)', () => {
    const r = { role: 'student', present: false, enrollmentId: 'recENR', attendanceDetail: 'Regular' };
    expect(isCheckInAbsence(r)).toBe(true);
    expect(isCheckInAbsence({ ...r, present: true })).toBe(false);
    expect(isCheckInAbsence({ ...r, enrollmentId: null })).toBe(false);
    expect(isCheckInAbsence({ ...r, attendanceDetail: 'Enrolled! - Paused' })).toBe(false);
    expect(isCheckInAbsence({ ...r, role: 'coach' })).toBe(false);
    for (const d of ['mu - make-up', 'Drop-in', 'di - drop-in', 'Observing', 't - trial']) expect(isCheckInAbsence({ ...r, attendanceDetail: d })).toBe(false);
  });
});
