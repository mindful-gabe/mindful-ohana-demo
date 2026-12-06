// v1.9.0: end-of-day review with PERSONAL reviewer PINs, signed + logged sends.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { parseReviewerList, reviewerPinEnv, signReviewedText as serverSign } from '../server/reviewers.mjs';
import { signReviewedText as clientSign } from '../src/domain/reviewSignature';

const NOW = Date.parse('2026-11-19T05:30:00Z'); // 7:30 PM HST Nov 18
const GABE_PHONE = '+18085550100';
const PARENT = '+18085550142';
const KEYS = { QUO_API_KEY: 'quo-test-key', QUO_FROM_NUMBER: '+18085550185' };
const MILO = { label: 'Coach Milo', head: false, title: 'Coach', first: 'Milo' };
const GABE = { label: 'Head Coach Gabe', head: true, title: 'Head Coach', first: 'Gabe' };

function setup(extra: Record<string, string> = {}, profile = 'test') {
  const env = {
    AIRTABLE_PAT: 'patFAKEunitTest190.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'),
    MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), MIMA_REVIEWER_MILO_PIN_HASH: hashPin('3746'), ...extra,
  };
  const cfg = loadSecureConfig(env);
  const sent: { body: { content: string; to: string[] } }[] = [];
  let quoOk = true;
  const fetchImpl = async (_url: string, init: { body: string }) => {
    sent.push({ body: JSON.parse(init.body) });
    return quoOk ? new Response(JSON.stringify({ data: { id: `ACmsg${sent.length}`, status: 'queued' } }), { status: 202 }) : new Response('{}', { status: 500 });
  };
  const store = memoryStore();
  const logs: string[] = [];
  const h = createSecureHandler(cfg, { client: { fields: {} }, store, now: () => NOW, fetchImpl, log: (s: string) => logs.push(s) });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const base = { Origin: 'http://x.test', Authorization: `Bearer ${device}`, 'Content-Type': 'application/json' };
  const req = (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    h(new Request(`http://x.test${path}`, { method: init.method || 'GET', headers: { ...base, ...(init.headers || {}) }, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) }), { ip: '2.2.2.2' });
  const auth = (reviewer: string, pin: string) => req('/api/review/auth', { method: 'POST', body: { reviewer, pin } });
  const send = (token: string | null, body: Record<string, unknown>) => req('/api/review/send', { method: 'POST', body, headers: token ? { 'X-Reviewer-Token': token } : {} });
  return { req, auth, send, sent, store, logs, cfg, coach, setQuo: (ok: boolean) => (quoOk = ok), secret: env.SESSION_SECRET };
}
const msg = (over: Record<string, unknown> = {}) => ({ to: GABE_PHONE, text: "Aloha Nora, we missed Finn today. Is everything alright? - Mindful Martial Arts team", requestId: 'rev-000001', kind: 'absence-checkin', approvedAt: '2026-11-19T05:29:00.000Z', originalText: "Aloha Nora, we missed Finn at class today. Is everything alright? - Mindful Martial Arts team", student: 'Finn Rowan', ...over });

describe('§33 signature', () => {
  it('replaces the plain team sign-off with the reviewer signature (never doubled, idempotent)', () => {
    const t = 'Aloha Nora, see you Tuesday! - Mindful Martial Arts team';
    const out = serverSign(t, MILO);
    expect(out).toBe('Aloha Nora, see you Tuesday!\nAloha, Coach Milo (drafted with some AI help)');
    expect(serverSign(out, MILO)).toBe(out);
    expect(serverSign('Hi there', GABE)).toBe('Hi there\nAloha, Coach Gabe (drafted with some AI help)');
    // another reviewer re-sends: only the sender is named
    expect(serverSign(out, GABE)).toBe('Aloha Nora, see you Tuesday!\nAloha, Coach Gabe (drafted with some AI help)');
  });
  it("v1.14.62: Gabe's bare '-Coach Gabe' sign-off is replaced by '<Coach> (drafted with AI help)'; never a name alone", () => {
    const t = "Hi Nora, Coach Gabe here following up personally. ... I'm looking forward to having you join our academy! -Coach Gabe";
    const body = t.replace(' -Coach Gabe', '');
    expect(serverSign(t, GABE)).toBe(`${body}\nAloha, Coach Gabe (drafted with some AI help)`);
    expect(serverSign(t, MILO)).toBe(`${body}\nAloha, Coach Milo (drafted with some AI help)`);
  });
  it('client preview == server text', () => {
    for (const t of ['Hi - Mindful Martial Arts team', 'Plain', 'Bye -Coach Gabe', 'x\n- Coach Milo (drafted with AI help)'])
      for (const r of [MILO, GABE]) expect(clientSign(t, r)).toBe(serverSign(t, r));
  });
  it('reviewer list + env names', () => {
    expect(parseReviewerList('').map((r: { key: string }) => r.key)).toEqual(['gabe', 'milo', 'thea']);
    expect(parseReviewerList('rebecca:Assistant Coach:Rebecca, bad entry,X:y:z').map((r: { key: string }) => r.key)).toEqual(['rebecca']);
    expect(reviewerPinEnv('thea')).toBe('MIMA_REVIEWER_THEA_PIN_HASH');
  });
});

describe('§33 server', () => {
  it('v1.14.65: a hand-edited text is signed without the AI note; handEdited must be a boolean', async () => {
    const { auth, send } = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: GABE_PHONE });
    const t = (await (await auth('milo', '3746')).json()).token;
    expect((await send(t, msg({ requestId: 'rev-000077', handEdited: 'yes' }))).status).toBe(400);
    const r = await send(t, msg({ requestId: 'rev-000078', text: 'Aloha Nora, Finn did great today!\nAloha, Coach Milo (drafted with some AI help)', handEdited: true }));
    expect(r.status).toBe(201);
    expect((await r.json()).finalText).toBe('Aloha Nora, Finn did great today!\nAloha, Coach Milo');
  });
  it('lists only reviewers whose personal PIN is set; never hashes', async () => {
    const { req } = setup();
    const j = await (await req('/api/review/reviewers')).json();
    expect(j.reviewers.map((r: { key: string }) => r.key)).toEqual(['gabe', 'milo']);
    expect(j.reviewers[0]).toEqual({ key: 'gabe', label: 'Head Coach Gabe', title: 'Head Coach', first: 'Gabe', head: true });
    expect(JSON.stringify(j)).not.toMatch(/scrypt|1928|3746/);
  });
  it('personal PIN only: the shared coach PIN and the wrong person fail; wrong tries count toward lockout', async () => {
    const { auth, logs } = setup();
    expect((await auth('milo', '5555')).status).toBe(401); // shared coach PIN is not a reviewer PIN
    expect((await auth('milo', '1928')).status).toBe(401); // Gabe's PIN for Milo
    expect((await auth('thea', '1234')).status).toBe(401); // no PIN set for Thea
    const ok = await auth('milo', '3746');
    expect(ok.status).toBe(200);
    const j = await ok.json();
    expect(j.reviewer.label).toBe('Coach Milo');
    expect(j.expiresAt - NOW).toBe(30 * 60_000);
    expect(logs.join('\n')).not.toMatch(/3746|1928|5555/);
  });
  it('a reviewer token is not an iPad session and not a coach session', async () => {
    const { auth, req } = setup();
    const t = (await (await auth('milo', '3746')).json()).token;
    expect((await req('/api/roster?date=2026-11-18', { headers: { Authorization: `Bearer ${t}` } })).status).toBe(401);
    expect((await req('/api/sms/send', { method: 'POST', body: { to: GABE_PHONE, text: 'x', requestId: 'req-000009' }, headers: { 'X-Coach-Token': t } })).status).toBe(403);
  });
  it('sends ONE approved text signed by the reviewer, and logs reviewer, edits, time and the Quo result', async () => {
    const { auth, send, sent, store, req, coach } = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: GABE_PHONE });
    const t = (await (await auth('milo', '3746')).json()).token;
    expect((await send(null, msg())).status).toBe(403);
    const r = await send(t, msg());
    expect(r.status).toBe(201);
    const j = await r.json();
    // v1.14: an absence check-in gets the absence sign-off; every other kind keeps "- Mindful Martial Arts Team (…)".
    expect(j.finalText).toBe('Aloha Nora, we missed Finn today. Is everything alright?\nAloha, Coach Milo (drafted with some AI help)');
    expect(sent).toHaveLength(1);
    expect(sent[0].body.content).toBe(j.finalText);
    // same requestId again: never a second text
    expect((await send(t, msg())).status).toBe(200);
    expect(sent).toHaveLength(1);
    const log = await store.get('reviewlog:2026-11-18');
    expect(log[0]).toMatchObject({ reviewer: 'milo', reviewerLabel: 'Coach Milo', kind: 'absence-checkin', student: 'Finn Rowan', to: '***0100', edited: true, result: 'sent', quoId: 'ACmsg1', approvedAt: '2026-11-19T05:29:00.000Z', test: true });
    const view = await (await req('/api/review/log?date=2026-11-18', { headers: { 'X-Coach-Token': coach } })).json();
    expect(view.entries).toHaveLength(2);
    expect(JSON.stringify(view)).not.toContain('5550100');
  });
  it('TEST allowlist still applies (a parent number is blocked and the block is logged)', async () => {
    const { auth, send, sent, store } = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: GABE_PHONE });
    const t = (await (await auth('gabe', '1928')).json()).token;
    const r = await send(t, msg({ to: PARENT, requestId: 'rev-000002' }));
    expect(r.status).toBe(403);
    expect(sent).toHaveLength(0);
    expect((await store.get('reviewlog:2026-11-18'))[0]).toMatchObject({ reviewer: 'gabe', result: 'not_allowed_on_test' });
  });
  it('v1.9.3: a Lost & Found text follows the same rules (TEST allowlist: parent blocked, Gabe OK; signed by the reviewer)', async () => {
    const { auth, send, sent } = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: GABE_PHONE });
    const t = (await (await auth('milo', '3746')).json()).token;
    const text = 'Aloha! Something was left at the studio today. Is it yours? See photos: https://attendance-test.example.invalid/lost. Mahalo! - Mindful Martial Arts Team';
    const lf = { kind: 'lost-found', text, originalText: text, student: 'Kai Test' };
    expect((await send(t, msg({ ...lf, to: PARENT, requestId: 'rev-lf0001' }))).status).toBe(403);
    expect(sent).toHaveLength(0);
    expect((await send(t, msg({ ...lf, to: GABE_PHONE, requestId: 'rev-lf0002' }))).status).toBe(201);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.content).toMatch(/\/lost\. Mahalo!\nAloha, Coach Milo \(drafted with some AI help\)$/);
  });
  it('a Quo failure is logged and nothing is marked sent; needs approvedAt + kind; no key = off', async () => {
    const a = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: GABE_PHONE });
    const t = (await (await a.auth('gabe', '1928')).json()).token;
    a.setQuo(false);
    expect((await a.send(t, msg({ requestId: 'rev-000003' }))).status).toBe(502);
    expect((await a.store.get('reviewlog:2026-11-18'))[0].result).toBe('quo_failed');
    expect((await a.send(t, msg({ requestId: 'rev-000004', approvedAt: undefined }))).status).toBe(400);
    expect((await a.send(t, msg({ requestId: 'rev-000004', kind: undefined }))).status).toBe(400);
    expect((await a.send(t, msg({ requestId: 'rev-000004', extra: 1 }))).status).toBe(400);
    const b = setup({ MIMA_SMS_DRY_RUN: '0' }); // v1.12.x: TEST without a key is a dry run unless MIMA_SMS_DRY_RUN=0
    const t2 = (await (await b.auth('gabe', '1928')).json()).token;
    expect((await b.send(t2, msg())).status).toBe(503);
    expect(b.sent).toHaveLength(0);
  });
  it('a reviewer whose PIN was removed is signed out at once', async () => {
    const a = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: GABE_PHONE });
    const t = (await (await a.auth('milo', '3746')).json()).token;
    const b = setup({ ...KEYS, MIMA_SMS_TEST_ALLOWLIST: GABE_PHONE, MIMA_REVIEWER_MILO_PIN_HASH: '' });
    expect((await b.send(t, msg())).status).toBe(403);
    // a forged reviewer token for a non-reviewer key
    const forged = signSession({ role: 'reviewer', gymId: a.cfg.gymId, now: NOW, sub: 'thea' }, a.secret).token;
    expect((await a.send(forged, msg())).status).toBe(403);
  });
});
