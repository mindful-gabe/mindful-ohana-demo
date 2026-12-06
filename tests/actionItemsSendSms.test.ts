// The paste-ready Airtable send script (airtable/automations/actionItemsSendSms.js), its tested core,
// and the parity test proving the app's Send check and the script pick the SAME recipients. A fake base and a mocked Quo only:
// nothing here talks to Airtable or Quo. Fake 808-555-01xx numbers only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs helper
import { fakeBase } from '../scripts/airtable-script-runner.mjs';
// @ts-expect-error plain .mjs helper
import { buildSendSms } from '../scripts/build-airtable-send-sms.mjs';
// @ts-expect-error plain .mjs module
import * as core from '../airtable/automations/actionItemsSendSmsCore.mjs';
// @ts-expect-error plain .mjs server module
import { ACTION_ITEMS_LIVE, ACTION_ITEMS_TEST, actionItemWriteKind, actionItemsSendAllowlist, resolveSendRecipients } from '../server/actionItems.mjs';
// @ts-expect-error plain .mjs server module
import { smsE164 as appE164, loadSecureConfig, hashPin } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
import { sendStateText } from '../src/domain/actionItemSend';

const root = join(__dirname, '..');
const SCRIPT = readFileSync(join(root, 'airtable/automations/actionItemsSendSms.js'), 'utf8');
const NOW = Date.parse('2026-11-30T21:00:00Z'); // Mon 30 Nov, 11 AM HST
const LIVE = core.SITES.live, TEST = core.SITES.test;
const N = (k: number) => `+1808555${String(100 + k).padStart(4, '0')}`; // +1808555 0101.. fake
const ITEM = 'recDemovYOBARSSZK';
const sid = (k: number) => `recStudentAaaaaa${k}`; // 17 chars, a valid record id
const gid = (tag: string) => `recGua${tag}`.padEnd(17, 'x');
const LOG_FIELD = 'fldDemoNvANPslZGJ';
const TEN = /\d{10}/;
const ALL_OPTIONS = [core.SEND_NOW, core.SCHEDULED_AFTER_AUDIT, core.SENDING, core.SENT, core.ERROR_NO_NUMBER, core.ERROR_BAD_NUMBER, core.HELD, core.BLOCKED, core.NOT_SENT, core.PARTIAL, core.RETRY_CHECKED];

type G = { id: string; phone?: string | null; nv?: unknown }; // GDB-29: nv = needs_verification value (absent = unticked)
type World = { students: { id: string; g1: string[]; g2: string[] }[]; guardians: G[]; missing?: string[] };
/** The fake base: Action Items (one item), Students, Guardians. `missing` guardian ids are linked but can't be read. */
function scriptBase(w: World, o: { site?: typeof LIVE; recipient?: string; send?: string; item?: Record<string, unknown>; options?: string[]; studentIds?: string[]; nvField?: boolean } = {}) {
  const S = o.site ?? LIVE;
  const F = S.fields;
  const item = { id: ITEM, cells: { [F.sendSms]: { name: o.send ?? core.SEND_NOW }, [F.proposedRecipient]: { name: o.recipient ?? 'Guardian 1' }, [F.proposedSms]: 'Aloha! Tuesday 3:10 works.',
    [F.student]: (o.studentIds ?? w.students.map((s) => s.id)).map((id) => ({ id })), [LOG_FIELD]: 'drafted Nov 29', ...o.item } as Record<string, unknown> };
  return fakeBase(S.baseId, {
    [S.table]: { fields: [{ id: F.sendSms, options: { choices: (o.options ?? ALL_OPTIONS).map((name) => ({ name })) } }, { id: LOG_FIELD, name: core.SMS_LOG_FIELD_NAME }, ...Object.values(F).filter((f) => f !== F.sendSms).map((id) => ({ id }))], records: [item] },
    [S.students]: { fields: [{ id: S.guardian1 }, { id: S.guardian2 }], records: w.students.map((s) => ({ id: s.id, cells: { [S.guardian1]: s.g1.map((id) => ({ id })), [S.guardian2]: s.g2.map((id) => ({ id })) } })) },
    [S.guardians]: { fields: [{ id: S.phone }, ...(S.needsVerification && o.nvField !== false ? [{ id: S.needsVerification }] : [])], records: w.guardians.filter((g) => !(w.missing || []).includes(g.id)).map((g) => ({ id: g.id, cells: { [S.phone]: g.phone ?? null, ...(S.needsVerification && g.nv !== undefined ? { [S.needsVerification]: g.nv } : {}) } })) },
  });
}
type QuoReply = 'ok' | number | 'noid' | 'hang' | 'throw';
/** What the fake Quo answers to the duplicate-check GET: 'real' = the messages this fake accepted (default), or a fixed reply. */
type QuoHistory = 'real' | 'throw' | number | 'badjson' | { data: unknown[] } | { unfiltered: unknown[] };
function quo(replies: QuoReply[] = [], onCall: (n: number) => void = () => {}, tag = 'q', history: QuoHistory = 'real', shared?: { id: string; to: string[]; text: string; direction: string; createdAt: string }[]) {
  const calls: { url: string; headers: Record<string, string>; body: { content: string; from: string; to: string[] } }[] = [];
  const gets: { url: string; headers: Record<string, string> }[] = [];
  const accepted: { id: string; to: string[]; text: string; direction: string; createdAt: string }[] = shared ?? []; // one Quo account for every run when shared
  const fetchImpl = vi.fn(async (url: string, init: { method?: string; headers: Record<string, string>; body?: string }) => {
    if (init.method === 'GET') {
      gets.push({ url, headers: init.headers });
      if (history === 'throw') throw new Error('socket hang up');
      if (typeof history === 'number') return new Response('{"message":"oops"}', { status: history });
      if (history === 'badjson') return new Response('not json', { status: 200 });
      const to = String(new URL(url).searchParams.get('participants'));
      if (typeof history === 'object' && 'unfiltered' in history) return new Response(JSON.stringify({ data: (history as { unfiltered: unknown[] }).unfiltered }), { status: 200 });
      const pool = (history === 'real' ? accepted : (history as { data: unknown[] }).data) as { to?: string[]; participants?: string[] }[];
      return new Response(JSON.stringify({ data: pool.filter((m) => [...(m.to ?? []), ...(m.participants ?? [])].includes(to)) }), { status: 200 });
    }
    calls.push({ url, headers: init.headers, body: JSON.parse(String(init.body)) });
    onCall(calls.length);
    const r = replies[calls.length - 1] ?? 'ok';
    if (r === 'hang') return new Promise(() => {});
    if (r === 'throw') throw new Error('socket hang up');
    if (r === 'noid') return new Response('accepted', { status: 202 }); // Quo took it but the body has no usable id
    if (typeof r === 'number') return new Response('{"message":"oops"}', { status: r });
    const id = `AC${tag.repeat(6)}${calls.length}`;
    const b = calls[calls.length - 1].body;
    accepted.push({ id, to: b.to, text: b.content, direction: 'outgoing', createdAt: new Date(NOW).toISOString() });
    return new Response(JSON.stringify({ data: { id, status: 'queued' } }), { status: 202 });
  });
  return { calls, gets, fetchImpl };
}
const secrets = (allow: string, extra: Record<string, string> = {}) => ({ QUO_KEY: 'quo-key-FAKE-not-real', QUO_FROM: 'PNfakeStudioLine1', SMS_ALLOWLIST: allow, ...extra });
const inputOf = (sec: Record<string, string>, cfg: Record<string, unknown> = { recordId: ITEM }) => ({ config: () => cfg, secret: (n: string) => sec[n] });

/** Run the GENERATED paste-ready file exactly as Airtable would: globals base, input, output, console, fetch. */
async function runGenerated(base: unknown, input: unknown, fetchImpl: unknown) {
  const logs: string[] = [];
  const outputs: Record<string, unknown> = {};
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  // DSB review H1: Airtable automation scripts have NO timers, so the generated file runs with setTimeout & co. undefined
  await new AsyncFunction('base', 'input', 'output', 'console', 'fetch', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', SCRIPT)(
    base, input, { set: (k: string, v: unknown) => { outputs[k] = v; } }, { log: (m: string) => logs.push(String(m)) }, fetchImpl, undefined, undefined, undefined, undefined);
  return { logs, outputs };
}
type RunOpts = Parameters<typeof scriptBase>[1] & { allow?: string; replies?: QuoReply[]; sec?: Record<string, string>; now?: () => number; onCall?: (n: number) => void; tag?: string; prebuilt?: ReturnType<typeof scriptBase> };
async function run(w: World, o: RunOpts = {}) {
  const { base, writes } = o.prebuilt ?? scriptBase(w, o);
  const q = quo(o.replies, o.onCall, o.tag);
  const logs: string[] = [];
  const res = await core.runSendSms({ base, input: inputOf(o.sec ?? secrets(o.allow ?? 'OPEN')), fetchImpl: q.fetchImpl, ...(o.now ? { now: o.now } : { nowMs: NOW }), log: (m: string) => logs.push(m) });
  const S = o.site ?? LIVE;
  const cells = (base.getTable(S.table) as unknown as { fields: unknown }) && (writes as { records: { fields: Record<string, unknown> }[] }[]).flatMap((x) => x.records.map((r) => r.fields));
  const last = Object.assign({}, ...cells) as Record<string, unknown>;
  return { res, writes: cells, last, q, logs, sentTo: q.calls.map((c) => c.body.to[0]), S };
}
const W1: World = { students: [{ id: sid(1), g1: [gid('A')], g2: [gid('B')] }], guardians: [{ id: gid('A'), phone: N(1) }, { id: gid('B'), phone: N(2) }] };

describe('the paste-ready file', () => {
  it('is up to date with the core, has no import/export, reads secrets only via input.secret, one fixed Quo host', () => {
    expect(SCRIPT).toBe(buildSendSms());
    expect(SCRIPT).not.toMatch(/^\s*(import|export)\b/m);
    expect(SCRIPT).toContain("readSecret(input, 'QUO_KEY')");
    expect(SCRIPT.match(/https?:\/\/[^\s'"`]+/g)).toEqual(['https://api.openphone.com']);
    expect(SCRIPT).not.toMatch(/sms_to_send|fldDemoaqucNQZtRs|send_sms_text_message|fldDemoTmCxSajVvd/); // never the shared guardian mailbox
    expect(SCRIPT).not.toMatch(/deleteRecords?Async|createRecords?Async/);
    expect(SCRIPT).not.toMatch(TEN);
    expect(SCRIPT).not.toMatch(/setTimeout\s*\(|setInterval\s*\(|withTimeout/); // H1: no timers in Airtable scripts
    expect(SCRIPT).toContain('now: () => Date.now()');
  });
  it('DSB round 2 item 5: the trigger needs an unclaimed log for Send Now, and nothing tells anyone to clear the Quo id', () => {
    expect(SCRIPT).toMatch(/\(a\) Send SMS message\? = Send Now AND .*Sent at empty\n\/\/ +AND SMS send log does not contain "claimed "/);
    expect(SCRIPT.match(/clear\w* (the )?Quo/gi)).toEqual(['clearing the Quo']); // only "never by clearing the Quo message ID"
    expect(SCRIPT).toContain('30 selectRecords queries and 50 fetches per run');
  });
  it('core field ids match the app studio map; core smsE164 = the app smsE164', () => {
    for (const [s, m] of [[LIVE, ACTION_ITEMS_LIVE], [TEST, ACTION_ITEMS_TEST]] as const) {
      expect(s.baseId).toBe(m.baseId);
      expect(s.table).toBe(m.table);
      for (const [k, v] of Object.entries(s.fields)) expect(v, k).toBe(m.fields[k]);
    }
    for (const v of ['', '808-555-0101', '(808) 555-0101', '1 808 555 0101', '+18085550101', '555-0101', '+15555550101', '+44 20 7946 0958', 'call me', '18085550101x', null]) expect(core.smsE164(v), String(v)).toBe(appE164(v));
  });
  it('end to end through the generated file: claims, texts Guardian 1 once, writes Sent / Sent at / Quo id, output result', async () => {
    const { base, writes } = scriptBase(W1);
    const q = quo();
    const { outputs, logs } = await runGenerated(base, inputOf(secrets(N(1))), q.fetchImpl);
    expect(outputs.result).toBe('sent');
    expect(q.calls).toHaveLength(1);
    expect(q.calls[0]).toEqual({ url: 'https://api.openphone.com/v1/messages', headers: { Authorization: 'quo-key-FAKE-not-real', 'Content-Type': 'application/json' }, body: { content: 'Aloha! Tuesday 3:10 works.', from: 'PNfakeStudioLine1', to: [N(1)] } });
    const w = writes as { records: { fields: Record<string, unknown> }[] }[];
    // the Quo duplicate check: one GET (this number, the studio line, since the claim) before the POST
    expect(q.gets).toHaveLength(1);
    const g = new URL(q.gets[0].url);
    expect([g.origin + g.pathname, g.searchParams.get('phoneNumberId'), g.searchParams.get('participants')]).toEqual(['https://api.openphone.com/v1/messages', 'PNfakeStudioLine1', N(1)]);
    expect(Math.abs(Date.parse(String(g.searchParams.get('createdAfter'))) - (Date.now() - 60_000))).toBeLessThan(60_000);
    // H1: claim, "sending" line BEFORE the POST, then the final state (the "sent" line + Quo id go in the very next write)
    expect(w).toHaveLength(3);
    expect(w[0].records[0].fields[LIVE.fields.sendSms]).toEqual({ name: core.SENDING });
    expect(String(w[1].records[0].fields[LOG_FIELD])).toMatch(/\nsending run \w+: Guardian 1 guardian recGuaAx+$/);
    expect(w[2].records[0].fields).toMatchObject({ [LIVE.fields.sendSms]: { name: core.SENT }, [LIVE.fields.quoMessageId]: 'ACqqqqqq1' });
    expect(Math.abs(Date.parse(String(w[2].records[0].fields[LIVE.fields.sentAt])) - Date.now())).toBeLessThan(60_000); // the real clock in the pasted file
    expect(String(w[2].records[0].fields[LOG_FIELD])).toMatch(/^drafted Nov 29\nclaimed \w{3} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M HST run (\w+) \(Guardian 1\) at \d{4}-\d\d-\d\dT[\d:.]+Z\nsending run \1: Guardian 1 guardian recGuaAx+\nsent run \1: Guardian 1 guardian recGuaAx+, Quo ACqqqqqq1 \(queued\)\nresult run \1: 1 of 1 guardian\(s\) have the text \(1 sent now\); Sent\ndone run \1 \(sent\)$/);
    for (const t of [...logs, JSON.stringify(w)]) { expect(t).not.toMatch(TEN); expect(t).not.toContain('quo-key-FAKE'); }
  });
});

describe('script core (design section 8, Job A item 5)', () => {
  it('Guardian 1 / Guardian 2 / Both text exactly the slot people, one message each, never a group text', async () => {
    expect((await run(W1, { recipient: 'Guardian 1' })).sentTo).toEqual([N(1)]);
    expect((await run(W1, { recipient: 'Guardian 2' })).sentTo).toEqual([N(2)]);
    const both = await run(W1, { recipient: 'Both' });
    expect(both.sentTo).toEqual([N(1), N(2)]);
    expect(both.q.calls.every((c) => c.body.to.length === 1)).toBe(true);
    expect(both.last).toMatchObject({ [LIVE.fields.sendSms]: { name: core.SENT }, [LIVE.fields.quoMessageId]: 'ACqqqqqq1,ACqqqqqq2' });
    expect(both.res).toEqual({ result: 'sent' });
  });
  it('the same person in both slots -> one text; two records with one number -> one text', async () => {
    const same: World = { students: [{ id: sid(1), g1: [gid('A')], g2: [gid('A')] }], guardians: [{ id: gid('A'), phone: N(1) }] };
    expect((await run(same, { recipient: 'Both' })).sentTo).toEqual([N(1)]);
    const twin: World = { students: [{ id: sid(1), g1: [gid('A')], g2: [gid('B')] }], guardians: [{ id: gid('A'), phone: N(1) }, { id: gid('B'), phone: '(808) 555-0101' }] };
    const r = await run(twin, { recipient: 'Both' });
    expect(r.sentTo).toEqual([N(1)]);
    expect(String(r.last[LOG_FIELD])).toMatch(/sent run \w+: Guardian 1 \+ Guardian 2 guardian recGuaAx+, Quo/);
  });
  it('Both where one guardian is not listed -> 0 texts, Blocked - not on test list', async () => {
    const r = await run(W1, { recipient: 'Both', allow: N(1) });
    expect(r.sentTo).toEqual([]);
    expect(r.last[LIVE.fields.sendSms]).toEqual({ name: core.BLOCKED });
    expect(r.res).toEqual({ result: 'not_sent', reason: 'not_listed' });
    expect(r.last[LIVE.fields.quoMessageId]).toBeUndefined();
  });
  it('no number -> 0 texts, Error - No Number; a bad number -> Error - Bad Number (all-or-nothing with Both)', async () => {
    const none = await run({ ...W1, guardians: [{ id: gid('A'), phone: N(1) }, { id: gid('B'), phone: '  ' }] }, { recipient: 'Both' });
    expect(none.sentTo).toEqual([]);
    expect(none.last[LIVE.fields.sendSms]).toEqual({ name: core.ERROR_NO_NUMBER });
    const bad = await run({ ...W1, guardians: [{ id: gid('A'), phone: N(1) }, { id: gid('B'), phone: '555-0101' }] }, { recipient: 'Both' });
    expect(bad.sentTo).toEqual([]);
    expect(bad.last[LIVE.fields.sendSms]).toEqual({ name: core.ERROR_BAD_NUMBER });
  });
  it('Quo refuses (422) the 2nd recipient -> partial: 1 Quo id stored, state "Partly sent (see log)", the log names Guardian 2', async () => {
    const r = await run(W1, { recipient: 'Both', replies: ['ok', 422] });
    expect(r.sentTo).toEqual([N(1), N(2)]);
    expect(r.res).toEqual({ result: 'partial' });
    expect(r.last[LIVE.fields.quoMessageId]).toBe('ACqqqqqq1');
    expect(r.last[LIVE.fields.sendSms]).toEqual({ name: core.PARTIAL });
    expect(r.last[LIVE.fields.sentAt]).toBeUndefined();
    expect(String(r.last[LOG_FIELD])).toMatch(/failed run \w+: Guardian 2 guardian recGuaBx+, Quo HTTP 422 \(not sent\)\nresult run \w+: 1 of 2 guardian\(s\) have the text \(1 sent now\); Partly sent/);
  });
  it('a failure on the 1st recipient stops before the 2nd (never tried) -> "Error - Not sent (see log)"', async () => {
    const r = await run(W1, { recipient: 'Both', replies: [400] });
    expect(r.sentTo).toEqual([N(1)]);
    expect(r.res).toEqual({ result: 'failed' });
    expect(r.last[LIVE.fields.sendSms]).toEqual({ name: core.NOT_SENT });
    expect(String(r.last[LOG_FIELD])).toMatch(/not tried run \w+: Guardian 2 guardian recGuaBx+ \(stopped after Quo refused Guardian 1\)/);
  });
  it('R2-M1: which Quo replies mean "not sent" vs MAYBE sent', async () => {
    for (const reply of [500, 502, 503, 504, 408, 'noid'] as QuoReply[]) {
      const r = await run(W1, { recipient: 'Guardian 1', replies: [reply] });
      expect(r.res, String(reply)).toEqual({ result: 'maybe_sent' });
      expect(r.last[LIVE.fields.sendSms], String(reply)).toEqual({ name: core.SENDING });
      expect(String(r.last[LOG_FIELD]), String(reply)).toMatch(new RegExp(`no answer run \\w+: Guardian 1 guardian recGuaAx+ - Quo HTTP ${reply === 'noid' ? 202 : reply}, maybe sent - check Quo before any retry`));
    }
    for (const reply of [400, 401, 403, 404, 422, 429] as QuoReply[]) {
      const r = await run(W1, { recipient: 'Guardian 1', replies: [reply] });
      expect(r.res, String(reply)).toEqual({ result: 'failed' });
      expect(r.last[LIVE.fields.sendSms], String(reply)).toEqual({ name: core.NOT_SENT });
    }
  });
  it('a dropped connection / Airtable fetch limit (fetch throws) -> "maybe sent - check Quo", state Sending, never retried', async () => {
    const r = await run(W1, { recipient: 'Guardian 1', replies: ['throw'] });
    expect(r.q.calls).toHaveLength(1);
    expect(r.res).toEqual({ result: 'maybe_sent' });
    expect(String(r.last[LOG_FIELD])).toMatch(/no answer run \w+: Guardian 1 guardian recGuaAx+ - maybe sent - check Quo before any retry/);
    expect(r.last[LIVE.fields.sendSms]).toEqual({ name: core.SENDING });
  });
  it('re-run on a record with a Quo id or Sent at, or not at Send Now -> no text and no change at all', async () => {
    for (const o of [{ item: { [LIVE.fields.quoMessageId]: 'ACold' } }, { item: { [LIVE.fields.sentAt]: '2026-11-30T20:00:00.000Z' } }, { send: core.SENT }, { send: core.SENDING }, { send: core.BLOCKED }]) {
      const r = await run(W1, o);
      expect(r.sentTo, JSON.stringify(o)).toEqual([]);
      expect(r.writes, JSON.stringify(o)).toEqual([]);
    }
  });
  it('the old trigger name "Yes, send now" still sends (before the A1 rename)', async () => {
    expect((await run(W1, { send: core.SEND_NOW_OLD })).sentTo).toEqual([N(1)]);
  });
  it('OPEN: LIVE base -> every valid number; TEST base -> treated as unset (Blocked); " OPEN" / "open" are never open', async () => {
    expect((await run(W1, { recipient: 'Both', allow: 'OPEN' })).sentTo).toEqual([N(1), N(2)]);
    const t = await run(W1, { site: TEST, recipient: 'Both', allow: 'OPEN' });
    expect(t.sentTo).toEqual([]);
    expect(t.last[TEST.fields.sendSms]).toEqual({ name: core.BLOCKED });
    expect(t.res).toEqual({ result: 'not_sent', reason: 'allowlist_unset' });
    for (const allow of [' OPEN', 'open', 'OPEN,' + N(1), '']) {
      const r = await run(W1, { recipient: 'Guardian 2', allow });
      expect(r.sentTo, allow).toEqual([]);
      expect(r.last[LIVE.fields.sendSms], allow).toEqual({ name: core.BLOCKED });
    }
    // TEST with a real list works the same as LIVE
    expect((await run(W1, { site: TEST, recipient: 'Guardian 1', allow: `${N(1)}, ${N(9)}` })).sentTo).toEqual([N(1)]);
  });
  it('fail closed before any text: unknown base, no recordId, missing options or log field, missing secrets, unresolvable guardians', async () => {
    const other = fakeBase('appDemoqqcHOboZGC', {});
    expect(await core.runSendSms({ base: other.base, input: inputOf(secrets('OPEN')), fetchImpl: vi.fn(), nowMs: NOW })).toEqual({ result: 'stopped', reason: 'unknown_base' });
    const noRec = scriptBase(W1);
    expect((await core.runSendSms({ base: noRec.base, input: inputOf(secrets('OPEN'), {}), fetchImpl: vi.fn(), nowMs: NOW })).reason).toBe('no_record');
    const noOpt = await run(W1, { options: [core.SEND_NOW, core.SENT] });
    expect(noOpt.res).toEqual({ result: 'stopped', reason: 'not_set_up' });
    expect(noOpt.writes).toEqual([]);
    // L2: the Quo secrets are checked BEFORE the claim: no text and no change at all
    const noKey = await run(W1, { sec: secrets('OPEN', { QUO_KEY: '' }) });
    expect(noKey.res).toEqual({ result: 'stopped', reason: 'not_set_up' });
    expect(noKey.sentTo).toEqual([]);
    expect(noKey.writes).toEqual([]);
    const badFrom = await run(W1, { sec: secrets('OPEN', { QUO_FROM: '+18085550101' }) });
    expect(badFrom.sentTo).toEqual([]);
    expect(badFrom.writes).toEqual([]);
    for (const [w, recipient, reason] of [
      [{ ...W1, missing: [gid('A')] }, 'Guardian 1', 'unresolved'],
      [{ ...W1, missing: [gid('A')] }, 'Both', 'unresolved'],
      [{ students: [{ id: sid(1), g1: [gid('A')], g2: [] }], guardians: [{ id: gid('A'), phone: N(1) }] }, 'Guardian 2', 'no_guardian'],
      [{ students: [], guardians: [] }, 'Guardian 1', 'no_student'],
    ] as [World, string, string][]) {
      const r = await run(w, { recipient });
      expect(r.res, reason).toEqual({ result: 'stopped', reason });
      expect(r.sentTo).toEqual([]);
      expect(String(r.last[LOG_FIELD])).toMatch(new RegExp(`couldn't resolve guardians \\(${reason}\\); nothing sent to anyone`));
      expect(r.last[LIVE.fields.sendSms], reason).toEqual({ name: core.NOT_SENT }); // L2: definitely nothing sent (not "maybe sent")
    }
    // Guardian 2 when only guardian_1's record is unreadable: guardian_1 is never read, so it sends to the guardian_2 person
    expect((await run({ ...W1, missing: [gid('A')] }, { recipient: 'Guardian 2' })).sentTo).toEqual([N(2)]);
  });
  it('logs and the SMS send log never hold a 10-digit run (or the key, or the message text)', async () => {
    const all: string[] = [];
    for (const o of [{ recipient: 'Both' }, { recipient: 'Both', allow: N(1) }, { recipient: 'Both', replies: ['ok', 422] as QuoReply[] }, { recipient: 'Both', replies: ['ok', 500] as QuoReply[] }, { recipient: 'Guardian 1', replies: ['throw'] as QuoReply[] }]) {
      const r = await run(W1, o);
      all.push(...r.logs, String(r.last[LOG_FIELD]));
    }
    for (const t of all) { expect(t).not.toMatch(TEN); expect(t).not.toContain('quo-key'); expect(t).not.toContain('Tuesday 3:10'); }
    // L5: only phone-shaped text is masked; Quo ids and record ids stay readable for the audit trail
    expect(core.safeLog('to +18085550101 or 8085550101')).toBe('to [number] or [number]');
    for (const ph of ['(808) 555-0101', '808-555-0101', '808.555.0101', '1 808 555 0101', '+1 (808) 555-0101', '+44 20 7946 0958', '18085550101', '123456789012'])
      expect(core.safeLog(`x ${ph} y`), ph).toBe('x [number] y');
    for (const id of ['AC1234567890abcdef', 'recDemobMdEsuEapr', 'PN0123456789Ab', 'Quo AC' + '98765432' + '10', 'HTTP 500', 'run k3j9x0'])
      expect(core.safeLog(id), id).toBe(id);
  });
  it('L4: more than 10 guardians in one slot -> unresolved (the app cap), nothing sent', async () => {
    const many = Array.from({ length: 11 }, (_, k) => gid(`M${k}`));
    const w: World = { students: [{ id: sid(1), g1: many, g2: [gid('B')] }], guardians: [...many.map((id, k) => ({ id, phone: N(10 + k) })), { id: gid('B'), phone: N(2) }] };
    const r = await run(w, { recipient: 'Guardian 1' });
    expect(r.res).toEqual({ result: 'stopped', reason: 'unresolved' });
    expect(r.sentTo).toEqual([]);
    const ten = await run({ ...w, students: [{ id: sid(1), g1: many.slice(0, 10), g2: [] }] }, { recipient: 'Guardian 1' });
    expect(ten.sentTo).toHaveLength(10);
    // Guardian 2 only reads guardian_2, so 11 guardian_1 links don't block it
    expect((await run(w, { recipient: 'Guardian 2' })).sentTo).toEqual([N(2)]);
  });
});

describe('DSB review fixes (H1, M1, L1)', () => {
  const F = LIVE.fields;
  const cellsOf = (b: ReturnType<typeof scriptBase>) => (b.base.getTable(LIVE.table) as unknown as { selectRecordsAsync: () => Promise<{ records: { getCellValue: (f: string) => unknown }[] }> });
  async function itemNow(b: ReturnType<typeof scriptBase>) {
    const r = (await cellsOf(b).selectRecordsAsync()).records[0];
    return { send: r.getCellValue(F.sendSms), quo: r.getCellValue(F.quoMessageId), sentAt: r.getCellValue(F.sentAt), log: String(r.getCellValue(LOG_FIELD) ?? '') };
  }
  /** The RETIRED manual retry (clear Quo message ID, set Send Now; A3's trigger now skips a claimed log): still safe if done. */
  async function coachRetry(b: ReturnType<typeof scriptBase>, extraLog = '') {
    const t = b.base.getTable(LIVE.table) as unknown as { updateRecordsAsync: (x: unknown) => Promise<void> };
    const log = (await itemNow(b)).log + extraLog;
    await t.updateRecordsAsync([{ id: ITEM, fields: { [F.quoMessageId]: '', [F.sendSms]: { name: core.SEND_NOW }, [LOG_FIELD]: log } }]);
  }

  it('M1: G1 sent, G2 refused (422) -> Partly sent; the retry texts ONLY G2, then Sent with both Quo ids', async () => {
    const b = scriptBase(W1, { recipient: 'Both' });
    const first = await run(W1, { prebuilt: b, replies: ['ok', 422] });
    expect(first.sentTo).toEqual([N(1), N(2)]);
    expect(first.res).toEqual({ result: 'partial' });
    expect(await itemNow(b)).toMatchObject({ send: { name: core.PARTIAL }, quo: 'ACqqqqqq1' });
    await coachRetry(b);
    const retry = await run(W1, { prebuilt: b, tag: 'r' });
    expect(retry.res).toEqual({ result: 'sent' });
    expect(retry.sentTo).toEqual([N(2)]); // G1 is never texted twice
    expect(retry.res).toEqual({ result: 'sent' });
    const after = await itemNow(b);
    expect(after.send).toEqual({ name: core.SENT });
    expect(after.quo).toBe('ACqqqqqq1,ACrrrrrr1'); // G1's id from run 1, G2's from the retry
    expect(after.log).toMatch(/skipped run \w+: Guardian 1 guardian recGuaAx+ already sent, Quo ACqqqqqq1/);
    // a third try with Quo id cleared again: Sent at still blocks it (no change); and even with Sent at cleared, nobody is re-texted
    await coachRetry(b);
    const third = await run(W1, { prebuilt: b });
    expect(third.sentTo).toEqual([]);
    expect(third.res).toEqual({ result: 'stopped', reason: 'already_sent' });
    const t = b.base.getTable(LIVE.table) as unknown as { updateRecordsAsync: (x: unknown) => Promise<void> };
    await t.updateRecordsAsync([{ id: ITEM, fields: { [F.sentAt]: null } }]);
    const fourth = await run(W1, { prebuilt: b, tag: 's' });
    expect(fourth.sentTo).toEqual([]);
    expect(fourth.res).toEqual({ result: 'sent' });
    expect((await itemNow(b)).quo).toBe('ACqqqqqq1,ACrrrrrr1');
  });

  it('M1: a retry after a "no answer" texts nobody until a person checks Quo and logs "checked: guardian <id> not sent"', async () => {
    const b = scriptBase(W1, { recipient: 'Both' });
    const first = await run(W1, { prebuilt: b, replies: ['ok', 'throw'] });
    expect(first.res).toEqual({ result: 'maybe_sent' });
    expect(await itemNow(b)).toMatchObject({ send: { name: core.SENDING }, quo: 'ACqqqqqq1' });
    await coachRetry(b);
    const blocked = await run(W1, { prebuilt: b });
    expect(blocked.sentTo).toEqual([]);
    expect(blocked.res).toEqual({ result: 'stopped', reason: 'unconfirmed_earlier_send' });
    expect((await itemNow(b)).log).toMatch(/MAY already have the text from an earlier run/);
    await coachRetry(b, `\nchecked: guardian ${gid('B')} not sent`);
    const ok = await run(W1, { prebuilt: b });
    expect(ok.sentTo).toEqual([N(2)]);
    expect(ok.res).toEqual({ result: 'sent' });
  });

  it('H1: a run killed while Quo hangs (no setTimeout in Airtable) still shows who was texted; the retry never re-texts them', async () => {
    const b = scriptBase(W1, { recipient: 'Both' });
    const q = quo(['ok', 'hang']);
    // the run never finishes (Quo hangs on Guardian 2); Airtable would kill it here
    void core.runSendSms({ base: b.base, input: inputOf(secrets('OPEN')), fetchImpl: q.fetchImpl, nowMs: NOW, log: () => {} });
    for (let i = 0; i < 50 && q.calls.length < 2; i++) await new Promise((r) => setImmediate(r));
    expect(q.calls.map((c) => c.body.to[0])).toEqual([N(1), N(2)]);
    const mid = await itemNow(b);
    expect(mid.quo).toBe('ACqqqqqq1'); // G1's Quo id was saved right after it went
    expect(mid.log).toMatch(/sent run \w+: Guardian 1 guardian recGuaAx+, Quo ACqqqqqq1/);
    expect(mid.log).toMatch(/sending run \w+: Guardian 2 guardian recGuaBx+$/);
    expect(mid.send).toEqual({ name: core.SENDING });
    // the trigger can't fire again (Quo id set); a coach retry refuses G2 (maybe sent) and never re-texts G1
    await coachRetry(b);
    const retry = await run(W1, { prebuilt: b });
    expect(retry.sentTo).toEqual([]);
    expect(retry.res).toEqual({ result: 'stopped', reason: 'unconfirmed_earlier_send' });
    expect(await itemNow(b)).toMatchObject({ send: { name: core.SENDING }, quo: 'ACqqqqqq1' });
  });

  it('H1: run deadline (Date.now based): no new text starts after 20 s; the rest is "not tried", state Partly sent', async () => {
    let t = NOW;
    const w: World = { students: [{ id: sid(1), g1: [gid('A'), gid('C')], g2: [gid('B')] }], guardians: [{ id: gid('A'), phone: N(1) }, { id: gid('C'), phone: N(3) }, { id: gid('B'), phone: N(2) }] };
    const r = await run(w, { recipient: 'Both', now: () => t, onCall: () => { t += 21_000; } }); // the 1st Quo call takes 21 s
    expect(r.sentTo).toEqual([N(1)]);
    expect(r.res).toEqual({ result: 'partial' });
    expect(r.last[F.sendSms]).toEqual({ name: core.PARTIAL });
    expect(r.last[F.quoMessageId]).toBe('ACqqqqqq1');
    expect(String(r.last[LOG_FIELD]).match(/not tried run \w+: .* \(run deadline\)/g)).toHaveLength(2);
    expect(core.RUN_DEADLINE_MS).toBe(20_000);
  });

  it('H1: the generated file runs end to end with setTimeout undefined, and a thrown Quo fetch is "maybe sent"', async () => {
    const { base } = scriptBase(W1, { recipient: 'Both' });
    const q = quo(['ok', 'throw']);
    const { outputs } = await runGenerated(base, inputOf(secrets('OPEN')), q.fetchImpl);
    expect(outputs.result).toBe('maybe_sent');
    expect(q.calls).toHaveLength(2);
  });

  async function setSend(b: ReturnType<typeof scriptBase>, name: string) {
    const t = b.base.getTable(LIVE.table) as unknown as { updateRecordsAsync: (x: unknown) => Promise<void> };
    await t.updateRecordsAsync([{ id: ITEM, fields: { [F.sendSms]: { name } } }]);
  }
  for (const [label, reply] of [['Quo 500', 500], ['a 202 with no message id', 'noid']] as [string, QuoReply][]) {
    it(`R2-M1: ${label} on Guardian 2 -> maybe sent; a Send Now retry texts NOBODY (no double text)`, async () => {
      const b = scriptBase(W1, { recipient: 'Both' });
      const first = await run(W1, { prebuilt: b, replies: ['ok', reply] });
      expect(first.sentTo).toEqual([N(1), N(2)]);
      expect(first.res).toEqual({ result: 'maybe_sent' });
      expect(await itemNow(b)).toMatchObject({ send: { name: core.SENDING }, quo: 'ACqqqqqq1' });
      await coachRetry(b);
      const retry = await run(W1, { prebuilt: b, tag: 'r' });
      expect(retry.sentTo).toEqual([]);
      expect(retry.res).toEqual({ result: 'stopped', reason: 'unconfirmed_earlier_send' });
      // R2-L1: the stop message names every step, including clearing Quo message ID (or the Retry option)
      expect((await itemNow(b)).log).toMatch(/MAY already have the text.*set Send = "Retry - I checked Quo, not sent"\. Nothing more sent/);
      expect((await itemNow(b)).log).not.toMatch(/clear Quo message ID/);
    });
  }
  it('Retry option after a killed run: texts ONLY the unconfirmed guardian, once; the script writes the "checked" line itself', async () => {
    const b = scriptBase(W1, { recipient: 'Both' });
    const q = quo(['ok', 'hang']);
    void core.runSendSms({ base: b.base, input: inputOf(secrets('OPEN')), fetchImpl: q.fetchImpl, nowMs: NOW, log: () => {} });
    for (let i = 0; i < 50 && q.calls.length < 2; i++) await new Promise((r) => setImmediate(r));
    expect(await itemNow(b)).toMatchObject({ send: { name: core.SENDING }, quo: 'ACqqqqqq1' }); // killed here
    // a person checks Quo (G2 did not get it) and picks the Retry option; Quo message ID is NOT cleared
    await setSend(b, core.RETRY_CHECKED);
    const retry = await run(W1, { prebuilt: b, tag: 'r' });
    expect(retry.sentTo).toEqual([N(2)]);
    expect(retry.res).toEqual({ result: 'sent' });
    const after = await itemNow(b);
    expect(after).toMatchObject({ send: { name: core.SENT }, quo: 'ACqqqqqq1,ACrrrrrr1' });
    expect(after.log).toMatch(/claimed .* run (\w+) \(Both\) from "Retry - I checked Quo, not sent" at \S+\nchecked: guardian recGuaBx+ not sent \(Retry option, run \1\)/);
    expect(after.log).toMatch(/skipped run \w+: Guardian 1 guardian recGuaAx+ already sent, Quo ACqqqqqq1/);
    expect(after.log.match(/checked: guardian/g)).toHaveLength(1); // only the unconfirmed one (G1 was confirmed sent)
    // picking Retry again on a Sent item changes nothing (Sent at is set)
    await setSend(b, core.RETRY_CHECKED);
    const again = await run(W1, { prebuilt: b, tag: 's' });
    expect(again.sentTo).toEqual([]);
    expect(again.res).toEqual({ result: 'stopped', reason: 'already_sent' });
  });
  it('Retry option also retries Partly sent / Not sent in one step (no Quo id clearing), and Send Now with a Quo id still stops', async () => {
    const b = scriptBase(W1, { recipient: 'Both' });
    await run(W1, { prebuilt: b, replies: ['ok', 422] });
    await setSend(b, core.SEND_NOW); // Quo id still set
    const before = (b.writes as unknown[]).length;
    const blocked = await run(W1, { prebuilt: b, tag: 'r' });
    expect(blocked.res).toEqual({ result: 'stopped', reason: 'already_sent' });
    expect(blocked.sentTo).toEqual([]);
    expect((b.writes as unknown[]).length).toBe(before); // the shared fake records every write; the blocked run added none
    await setSend(b, core.RETRY_CHECKED);
    const retry = await run(W1, { prebuilt: b, tag: 'r' });
    expect(retry.sentTo).toEqual([N(2)]);
    expect(retry.res).toEqual({ result: 'sent' });
    expect((await itemNow(b)).log).not.toMatch(/checked: guardian/); // nothing was unconfirmed
  });
  it('the preflight requires the Retry option too (all 8 options), else nothing changes', async () => {
    expect(core.REQUIRED_OPTIONS).toEqual([core.SENDING, core.SENT, core.ERROR_NO_NUMBER, core.ERROR_BAD_NUMBER, core.BLOCKED, core.NOT_SENT, core.PARTIAL, core.RETRY_CHECKED]);
    const r = await run(W1, { options: ALL_OPTIONS.filter((o) => o !== core.RETRY_CHECKED) });
    expect(r.res).toEqual({ result: 'stopped', reason: 'not_set_up' });
    expect(r.writes).toEqual([]);
  });

  it('L1: after claiming, the run re-reads and stops (no text) if the latest claim line is another run\'s', async () => {
    const b = scriptBase(W1, { recipient: 'Both' });
    const t = b.base.getTable(LIVE.table) as unknown as { updateRecordsAsync: (x: { id: string; fields: Record<string, unknown> }[]) => Promise<void> };
    const real = t.updateRecordsAsync.bind(t);
    let first = true;
    t.updateRecordsAsync = async (list) => {
      await real(list);
      if (first) { first = false; const log = String(list[0].fields[LOG_FIELD]); await real([{ id: ITEM, fields: { [LOG_FIELD]: `${log}\nclaimed Nov 30, 2026, 11:00 AM HST run otherRun1 (Both)` } }]); }
    };
    const origGet = b.base.getTable;
    b.base.getTable = (x: string) => (x === LIVE.table ? (t as never) : origGet(x));
    const r = await run(W1, { prebuilt: b });
    expect(r.res).toEqual({ result: 'stopped', reason: 'claim_lost' });
    expect(r.sentTo).toEqual([]);
  });
});

describe('M1 (DSB audit review): two overlapping runs on one item', () => {
  type T = { selectRecordsAsync: (o?: unknown) => Promise<unknown>; updateRecordsAsync: (l: unknown) => Promise<void>; getField: (f: string) => unknown };
  /** The same fake base, but every read and write of this run first passes `before()` (where the test can pause the run). */
  const gated = (b: ReturnType<typeof scriptBase>, before: () => Promise<void>) => ({
    id: b.base.id,
    getTable: (x: string) => {
      const t = b.base.getTable(x) as unknown as T;
      return { ...t, selectRecordsAsync: async (o?: unknown) => { await before(); return t.selectRecordsAsync(o); }, updateRecordsAsync: async (l: unknown) => { await before(); return t.updateRecordsAsync(l); } };
    },
  });
  /** A run whose every Airtable read/write and Quo POST waits for the test to let it take that one step. */
  function stepper(b: ReturnType<typeof scriptBase>, name: string, q: ReturnType<typeof quo>) {
    const waiting: (() => void)[] = [];
    let done = false;
    const before = () => new Promise<void>((r) => { waiting.push(r); });
    const fetchImpl = async (u: string, i: unknown) => { await before(); return q.fetchImpl(u, i as never); };
    const p = core.runSendSms({ base: gated(b, before), input: inputOf(secrets('OPEN'), { recordId: ITEM, runId: name }), fetchImpl, nowMs: NOW }).finally(() => { done = true; });
    return { p, step: () => waiting.shift()?.(), ready: () => waiting.length > 0, done: () => done };
  }
  const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
  const repick = async (b: ReturnType<typeof scriptBase>) => {
    const t = b.base.getTable(LIVE.table) as unknown as T;
    await t.updateRecordsAsync([{ id: ITEM, fields: { [LIVE.fields.sendSms]: { name: core.SEND_NOW } } }]); // a second Send Now while Sending
  };
  /**
   * DSB round 2, item 3: the END STATE of a two-run schedule. Every schedule ends in Sent / Partly sent / Not sent, or in Sending with
   * a "MAY" instruction; every guardian POSTed to has a "sent" (or "MAY") line; every claim line ever written is still in the log.
   */
  async function endState(b: ReturnType<typeof scriptBase>, posts: string[], tag: string, o: { lostClaims?: string[] } = {}) {
    const r = ((await (b.base.getTable(LIVE.table) as unknown as T).selectRecordsAsync()) as { records: { getCellValue: (f: string) => unknown }[] }).records[0];
    const state = (r.getCellValue(LIVE.fields.sendSms) as { name: string }).name;
    const log = String(r.getCellValue(LOG_FIELD) ?? '');
    if (state === core.SENDING) expect(log, `${tag}: Sending needs a MAY line\n${log}`).toMatch(/MAY/);
    else expect([core.SENT, core.PARTIAL, core.NOT_SENT], `${tag}: final state\n${log}`).toContain(state);
    const idOf = (n: string) => W1.guardians.find((g) => g.phone === n)!.id;
    for (const n of new Set(posts)) expect(log, `${tag}: POSTed ${idOf(n)} has no sent/MAY line\n${log}`).toMatch(new RegExp(`^(sent run \\S+: .*guardian ${idOf(n)}, Quo|.*guardian ${idOf(n)} MAY)`, 'm'));
    const claims = new Set<string>();
    for (const w of b.writes as { op: string; records?: { fields: Record<string, unknown> }[] }[]) for (const u of w.records ?? []) for (const l of String(u.fields[LOG_FIELD] ?? '').split('\n')) if (l.startsWith('claimed ')) claims.add(l);
    for (const c of claims) {
      if (o.lostClaims && !log.split('\n').includes(c)) { o.lostClaims.push(`${tag}: ${c.replace(/^claimed .* run (\S+) .*$/, '$1')}`); continue; }
      expect(log.split('\n'), `${tag}: claim line erased: ${c}`).toContain(c);
    }
    if (state === core.SENT) expect(r.getCellValue(LIVE.fields.sentAt), tag).toBeTruthy();
    return { state, log };
  }
  /** Run 1 already wrote its final state: a re-pick now is not an overlap (A3's trigger skips a log with "claimed "). */
  const finished = async (b: ReturnType<typeof scriptBase>) => {
    const r = ((await (b.base.getTable(LIVE.table) as unknown as T).selectRecordsAsync()) as { records: { getCellValue: (f: string) => unknown }[] }).records[0];
    return Boolean(r.getCellValue(LIVE.fields.sentAt)) || [core.SENT, core.PARTIAL, core.NOT_SENT].includes((r.getCellValue(LIVE.fields.sendSms) as { name: string }).name);
  };
  const PATTERNS = [['B', 'A'], ['A', 'B'], ['B', 'B', 'A'], ['A', 'A', 'B'], ['B', 'B', 'B', 'A'], ['A', 'A', 'A', 'B']];
  it('run 2 (a second Send Now) starts at every step boundary of run 1, then they interleave step by step (1:1, 1:2, 2:1, 1:3, 3:1): at most ONE text per guardian', async () => {
    let schedules = 0;
    const states: Record<string, number> = {};
    for (const pattern of PATTERNS) {
      for (let k = 0; k < 16; k++) {
        const b = scriptBase(W1, { recipient: 'Both' });
        const qA = quo([], () => {}, 'a');
        const qB = quo([], () => {}, 'b');
        const A = stepper(b, 'runA', qA);
        let B: ReturnType<typeof stepper> | null = null;
        await settle();
        for (let i = 0; i < 400 && !(A.done() && B?.done()); i++) {
          let who = i < k ? 'A' : pattern[(i - k) % pattern.length];
          if (who === 'B' && !B) { if (await finished(b)) break; await repick(b); B = stepper(b, 'runB', qB); await settle(); continue; }
          if (who === 'A' && A.done()) who = 'B';
          if (who === 'B' && B?.done()) who = 'A';
          if (who === 'B' && !B) break; // run 1 already finished: not an overlap
          (who === 'A' ? A : B!).step();
          await settle();
        }
        if (!B) continue;
        expect(A.done() && B?.done(), `k=${k} ${pattern.join('')}`).toBe(true);
        schedules++;
        const to = [...qA.calls, ...qB.calls].map((c) => c.body.to[0]);
        for (const n of new Set(to)) expect(to.filter((x) => x === n), `k=${k} ${pattern.join('')}`).toHaveLength(1);
        const end = await endState(b, to, `k=${k} ${pattern.join('')}`);
        states[end.state] = (states[end.state] ?? 0) + 1;
      }
    }
    // every overlapping schedule was checked (run 2 starts while run 1 is still going)
    // 93 of the 96 overlap (in 3, run 1 had already written its final state when run 2 would start); every end state shows up
    expect(schedules).toBe(93);
    expect(states).toEqual({ [core.SENT]: 43, [core.NOT_SENT]: 17, [core.SENDING]: 17, [core.PARTIAL]: 16 });
  });
  it('run 2 (a second Send Now) runs to the end at every step boundary of run 1, then run 1 goes on: at most ONE text per guardian', async () => {
    let boundaries = 0;
    const lostClaims: string[] = [];
    for (let k = 0; k < 40; k++) {
      const b = scriptBase(W1, { recipient: 'Both' });
      // one Quo account: run 1 can see (GET) what run 2 sent, as in real life
      const pool: { id: string; to: string[]; text: string; direction: string; createdAt: string }[] = [];
      const qA = quo([], () => {}, 'a', 'real', pool);
      const qB = quo([], () => {}, 'b', 'real', pool);
      const A = stepper(b, 'runA', qA);
      await settle();
      for (let i = 0; i < k && !A.done(); i++) { A.step(); await settle(); }
      if (A.done() || (await finished(b))) break;
      await repick(b);
      const B = stepper(b, 'runB', qB);
      await settle();
      for (let i = 0; i < 200 && !B.done(); i++) { B.step(); await settle(); }
      for (let i = 0; i < 200 && !A.done(); i++) { A.step(); await settle(); }
      expect(A.done() && B.done(), `k=${k}`).toBe(true);
      boundaries++;
      const to = [...qA.calls, ...qB.calls].map((c) => c.body.to[0]);
      for (const n of new Set(to)) expect(to.filter((x) => x === n), `k=${k}`).toHaveLength(1);
      await endState(b, to, `k=${k}`, { lostClaims });
    }
    expect(boundaries).toBeGreaterThan(10);
    // The one case no merge can fix without compare-and-set: run 2 runs START TO END inside the gap between one of run 1's reads and
    // the write after it, so run 1 never saw run 2's lines. Only run 2's CLAIM line can go (its "sent" lines are put back from Quo,
    // Sent / Sent at / Quo id stay); this happens only at the 3 gaps before run 1's claim write and its two "sending" writes.
    expect(lostClaims).toEqual(['k=1: runB', 'k=6: runB', 'k=11: runB']);
  });
  it('a run whose claim was taken over between its "sending" line and the POST stops without texting, and logs the guardian as not sent', async () => {
    const b = scriptBase(W1, { recipient: 'Guardian 1' });
    type U = { id: string; fields: Record<string, unknown> }[];
    const t = b.base.getTable(LIVE.table) as unknown as { updateRecordsAsync: (l: U) => Promise<void> };
    const real = t.updateRecordsAsync.bind(t);
    t.updateRecordsAsync = async (list: U) => {
      await real(list);
      const log = String(list[0].fields[LOG_FIELD] ?? '');
      // right after this run writes its "sending" line, another run claims the item
      if (/\nsending run runA: /.test(log) && !/runOther/.test(log)) await real([{ id: ITEM, fields: { [LOG_FIELD]: `${log}\nclaimed Nov 30, 2026, 11:00 AM HST run runOther (Guardian 1)` } }]);
    };
    const origGet = b.base.getTable;
    b.base.getTable = (x: string) => (x === LIVE.table ? (t as never) : origGet(x));
    const q = quo();
    const res = await core.runSendSms({ base: b.base, input: inputOf(secrets('OPEN'), { recordId: ITEM, runId: 'runA' }), fetchImpl: q.fetchImpl, nowMs: NOW });
    expect(res).toEqual({ result: 'stopped', reason: 'claim_lost' });
    expect(q.calls).toEqual([]);
    const r = (await (origGet(LIVE.table) as unknown as T).selectRecordsAsync()) as { records: { getCellValue: (f: string) => unknown }[] };
    const log = String(r.records[0].getCellValue(LOG_FIELD));
    expect(log).toMatch(/failed run runA: Guardian 1 guardian recGuaA\w+, claim lost before sending \(not sent\)/);
    // R3-M2: another run's claim is newer -> leave the item to it, and say so
    expect(log).toMatch(/stopped run runA: left to run runOther \(its claim is newer\)/);
    // the guardian is NOT left as "maybe sent" for the run that holds the item
    expect(core.priorSends(log).unconfirmed.size).toBe(0);
  });
  it('R3-M2: Send changed by hand while the run holds the item (nobody else claimed) -> the run still ends with a final state', async () => {
    const b = scriptBase(W1, { recipient: 'Both' });
    // right after Guardian 1's text, a person re-picks Send Now; no second run starts
    const q = quo([], (n) => { if (n === 1) void repick(b); });
    const res = await core.runSendSms({ base: b.base, input: inputOf(secrets('OPEN'), { recordId: ITEM, runId: 'runA' }), fetchImpl: q.fetchImpl, nowMs: NOW });
    expect(res).toEqual({ result: 'partial', reason: 'claim_lost' });
    expect(q.calls.map((c) => c.body.to[0])).toEqual([N(1)]);
    const { state, log } = await endState(b, [N(1)], 'M2');
    expect(state).toBe(core.PARTIAL);
    expect(log).toMatch(/^sent run runA: Guardian 1 guardian recGuaA\w+, Quo ACqqqqqq1/m);
    expect(log).toMatch(/^not tried run runA: Guardian 2 guardian recGuaB\w+ \(claim lost\)/m);
    expect(log).toMatch(/Retry: set Send = "Retry - I checked Quo, not sent"/);
    // ... and with nothing sent yet: Not sent, everyone "not tried (claim lost)"
    const b2 = scriptBase(W1, { recipient: 'Both' });
    const t = b2.base.getTable(LIVE.table) as unknown as T;
    const real = t.updateRecordsAsync.bind(t);
    let n = 0;
    (t as { updateRecordsAsync: (l: unknown) => Promise<void> }).updateRecordsAsync = async (l: unknown) => { await real(l); if (++n === 1) await repick(b2); };
    const origGet = b2.base.getTable;
    b2.base.getTable = (x: string) => (x === LIVE.table ? (t as never) : origGet(x));
    const q2 = quo();
    expect((await core.runSendSms({ base: b2.base, input: inputOf(secrets('OPEN'), { recordId: ITEM, runId: 'runA' }), fetchImpl: q2.fetchImpl, nowMs: NOW })).reason).toBe('claim_lost');
    expect(q2.calls).toEqual([]);
    const r2 = ((await (origGet(LIVE.table) as unknown as T).selectRecordsAsync()) as { records: { getCellValue: (f: string) => unknown }[] }).records[0];
    expect((r2.getCellValue(LIVE.fields.sendSms) as { name: string }).name).toBe(core.NOT_SENT);
    expect(String(r2.getCellValue(LOG_FIELD))).toMatch(/Send was changed while claiming; nothing sent by this run/);
  });
  it('R3-M1: a line another run writes between this run\'s writes is kept (every log write merges onto a fresh read)', async () => {
    const b = scriptBase(W1, { recipient: 'Both' });
    const t = b.base.getTable(LIVE.table) as unknown as T;
    const other = 'sent run runZ: Guardian 9 guardian recDemoqBcQYMfgYj, Quo ACzzzzzz1 (queued)';
    // another run's line lands right after this run's first POST (between two of this run's log writes)
    const q = quo([], async (n) => {
      if (n !== 1) return;
      const r = ((await t.selectRecordsAsync()) as { records: { getCellValue: (f: string) => unknown }[] }).records[0];
      await t.updateRecordsAsync([{ id: ITEM, fields: { [LOG_FIELD]: `${String(r.getCellValue(LOG_FIELD))}\n${other}` } }]);
    });
    await core.runSendSms({ base: b.base, input: inputOf(secrets('OPEN'), { recordId: ITEM, runId: 'runA' }), fetchImpl: q.fetchImpl, nowMs: NOW });
    await settle();
    const { state, log } = await endState(b, q.calls.map((c) => c.body.to[0]), 'merge');
    expect(state).toBe(core.SENT);
    expect(log.split('\n')).toContain(other);
    // the Quo message ID = every id the log shows as sent, from any run
    const r = ((await t.selectRecordsAsync()) as { records: { getCellValue: (f: string) => unknown }[] }).records[0];
    expect(String(r.getCellValue(LIVE.fields.quoMessageId)).split(',').sort()).toEqual(['ACqqqqqq1', 'ACqqqqqq2', 'ACzzzzzz1']);
  });
  it('read budget: 30 Airtable reads per run (Airtable\'s "Run a script" query limit) and under 50 fetches; past that the rest is "not tried (read limit)"', async () => {
    const w: World = { students: [{ id: sid(1), g1: Array.from({ length: 10 }, (_, k) => gid(`M${k}`)), g2: Array.from({ length: 10 }, (_, k) => gid(`P${k}`)) }],
      guardians: [...Array.from({ length: 10 }, (_, k) => ({ id: gid(`M${k}`), phone: N(10 + k) })), ...Array.from({ length: 10 }, (_, k) => ({ id: gid(`P${k}`), phone: N(30 + k) }))] };
    const b = scriptBase(w, { recipient: 'Both' });
    let reads = 0;
    const counted = { id: b.base.id, getTable: (x: string) => { const t = b.base.getTable(x) as unknown as T; return { ...t, selectRecordsAsync: (o?: unknown) => { reads++; return t.selectRecordsAsync(o); } }; } };
    const q = quo();
    const res = await core.runSendSms({ base: counted, input: inputOf(secrets('OPEN')), fetchImpl: q.fetchImpl, nowMs: NOW });
    expect(reads).toBeLessThanOrEqual(core.MAX_READS_PER_RUN);
    expect(core.MAX_READS_PER_RUN).toBe(30);
    expect(q.calls.length + q.gets.length).toBeLessThan(50);
    expect(res.result).toBe('partial');
    expect(q.calls).toHaveLength(12); // (30 - 4 fixed reads - 1 final) / 2 per text
    const r = ((await (b.base.getTable(LIVE.table) as unknown as T).selectRecordsAsync()) as { records: { getCellValue: (f: string) => unknown }[] }).records[0];
    const log = String(r.getCellValue(LOG_FIELD));
    expect(log.match(/^not tried run \S+: .*\(read limit\)$/gm)).toHaveLength(8);
    expect((r.getCellValue(LIVE.fields.sendSms) as { name: string }).name).toBe(core.PARTIAL);
    // ten guardians in one slot still all go in one run
    const w10: World = { students: [{ id: sid(1), g1: w.students[0].g1, g2: [] }], guardians: w.guardians };
    const q10 = quo();
    expect((await core.runSendSms({ base: scriptBase(w10, { recipient: 'Guardian 1' }).base, input: inputOf(secrets('OPEN')), fetchImpl: q10.fetchImpl, nowMs: NOW })).result).toBe('sent');
    expect(q10.calls).toHaveLength(10);
  });
});

describe('R3-M1: mergeLog (append-only log merge)', () => {
  it('keeps every fresh line in order and puts a dropped line back where it was', () => {
    expect(core.mergeLog(['d', 'claimB'], ['d', 'claimA'])).toEqual(['d', 'claimA', 'claimB']);
    expect(core.mergeLog(['d', 'a1', 'b1'], ['d', 'a1', 'a2'])).toEqual(['d', 'a1', 'a2', 'b1']);
    expect(core.mergeLog(['d', 'x'], ['d', 'x'])).toEqual(['d', 'x']);
    expect(core.mergeLog([], ['d', 'a'])).toEqual(['d', 'a']);
    expect(core.splitLog('a\n\n b \n')).toEqual(['a', ' b ']);
  });
});

describe('DSB round 2 item 4: Quo duplicate check right before each POST (Quo mocked, no real calls)', () => {
  const TEXT = 'Aloha! Tuesday 3:10 works.';
  const itemOf = async (b: ReturnType<typeof scriptBase>) => {
    const r = ((await (b.base.getTable(LIVE.table) as unknown as { selectRecordsAsync: () => Promise<unknown> }).selectRecordsAsync()) as { records: { getCellValue: (f: string) => unknown }[] }).records[0];
    return { send: (r.getCellValue(LIVE.fields.sendSms) as { name: string }).name, quo: r.getCellValue(LIVE.fields.quoMessageId), log: String(r.getCellValue(LOG_FIELD) ?? '') };
  };
  const go = async (b: ReturnType<typeof scriptBase>, q: ReturnType<typeof quo>) => core.runSendSms({ base: b.base, input: inputOf(secrets('OPEN'), { recordId: ITEM, runId: 'runA' }), fetchImpl: q.fetchImpl, nowMs: NOW });
  it('the same text already went out to that guardian (the log lost it) -> no POST; logged as sent with that Quo id', async () => {
    const b = scriptBase(W1, { recipient: 'Both' });
    const q = quo([], () => {}, 'q', { data: [{ id: 'ACdup0001', direction: 'outgoing', to: [N(1)], from: '+18085550199', text: TEXT, createdAt: new Date(NOW - 5000).toISOString() }] });
    expect((await go(b, q)).result).toBe('sent');
    expect(q.gets).toHaveLength(2); // one GET per guardian
    expect(q.calls.map((c) => c.body.to[0])).toEqual([N(2)]); // Guardian 1 was NOT texted again
    const it = await itemOf(b);
    expect(it.send).toBe(core.SENT);
    expect(String(it.quo).split(',').sort()).toEqual(['ACdup0001', 'ACqqqqqq1']);
    expect(it.log).toMatch(/^sent run runA: Guardian 1 guardian recGuaA\w+, Quo ACdup0001 \(found in Quo, not sent again\)$/m);
    expect(it.log).not.toMatch(TEN);
  });
  it('a different text, or an INCOMING message with the same words, does not count -> the POST goes', async () => {
    const b = scriptBase(W1, { recipient: 'Guardian 1' });
    const q = quo([], () => {}, 'q', { data: [
      { id: 'ACold0001', direction: 'outgoing', to: [N(1)], text: 'Aloha! Thursday works.' },
      { id: 'ACin00001', direction: 'incoming', from: N(1), participants: [N(1)], text: TEXT },
    ] });
    expect((await go(b, q)).result).toBe('sent');
    expect(q.calls.map((c) => c.body.to[0])).toEqual([N(1)]);
  });
  for (const [name, h] of [['the GET throws', 'throw'], ['Quo answers 500', 500], ['Quo answers 401', 401], ['the body is not JSON', 'badjson'], ['messages that are not for this number', { unfiltered: [{ id: 'ACx', direction: 'outgoing', to: [N(9)], text: TEXT }] }]] as const) {
    it(`${name} -> stop as MAYBE sent before any POST (state Sending, check Quo first)`, async () => {
      const b = scriptBase(W1, { recipient: 'Both' });
      const q = quo([], () => {}, 'q', h as never);
      expect((await go(b, q)).result).toBe('maybe_sent');
      expect(q.calls).toEqual([]);
      const it = await itemOf(b);
      expect(it.send).toBe(core.SENDING);
      expect(it.log).toMatch(/^no answer run runA: Guardian 1 guardian recGuaA\w+ - couldn't check Quo for an earlier copy, maybe sent - check Quo before any retry$/m);
      expect(it.log).toMatch(/^not tried run runA: Guardian 2 guardian recGuaB\w+/m);
      expect(it.log).toMatch(/MAYBE sent/);
    });
  }
  it('the GET looks back to the item\'s EARLIEST claim (minus a minute), on the studio line, for that one number; key in the header only', async () => {
    const early = '2026-11-29T20:00:00.000Z';
    const b = scriptBase(W1, { recipient: 'Guardian 1', item: { [LOG_FIELD]: `drafted Nov 29\nclaimed Nov 29, 2026, 10:00 AM HST run runOld (Guardian 1) at ${early}\nfailed run runOld: Guardian 1 guardian ${gid('A')}, Quo HTTP 422 (not sent)\nresult run runOld: 0 of 1 guardian(s) have the text (0 sent now); nothing sent to anyone. Retry: set Send = "Retry - I checked Quo, not sent"` } });
    const q = quo();
    expect((await go(b, q)).result).toBe('sent');
    const u = new URL(q.gets[0].url);
    expect(u.searchParams.get('createdAfter')).toBe(new Date(Date.parse(early) - 60_000).toISOString());
    expect([u.searchParams.get('phoneNumberId'), u.searchParams.get('participants'), q.gets[0].headers]).toEqual(['PNfakeStudioLine1', N(1), { Authorization: 'quo-key-FAKE-not-real' }]);
    expect(core.earliestClaimIso('claimed x run r (Both)', NOW)).toBe(new Date(NOW - 60_000).toISOString()); // no stamp -> this run
  });
  it('a re-run after a killed run whose POST did reach Quo (no "sent" line) -> Quo shows it, nobody is texted twice', async () => {
    // run 1: Quo took Guardian 1's text, then the run died before writing "sent"; a person picks the Retry option anyway
    const b = scriptBase(W1, { recipient: 'Guardian 1', send: core.RETRY_CHECKED, item: { [LOG_FIELD]: `drafted Nov 29\nclaimed Nov 30, 2026, 10:59 AM HST run runK (Guardian 1) at ${new Date(NOW - 60_000).toISOString()}\nsending run runK: Guardian 1 guardian ${gid('A')}` } });
    const q = quo([], () => {}, 'q', { data: [{ id: 'ACkilled01', direction: 'outgoing', to: [N(1)], text: TEXT, createdAt: new Date(NOW - 50_000).toISOString() }] });
    expect((await go(b, q)).result).toBe('sent');
    expect(q.calls).toEqual([]);
    expect((await itemOf(b)).quo).toBe('ACkilled01');
  });
});

describe('L3: the app list mode uses the script\'s strict number rule', () => {
  it('the app allowlist set equals the script allowlist set for the same value', () => {
    for (const raw of [`${N(1)},${N(2)}`, ' (808) 555-0101 , 1-808-555-0102', '+15555550101,5555550101', '+44 20 7946 0958', `junk, ${N(3)}`, '']) {
      const app = [...actionItemsSendAllowlist({ MIMA_ACTION_ITEMS_SEND_ALLOWLIST: raw })].sort();
      const script = [...core.parseAllowlist(raw, 'test').numbers].sort();
      expect(app, raw).toEqual(script);
    }
  });
});

/**
 * PARITY: the same fixture through (a) the app: the real Airtable client over a fake fetch -> guardianSlotsForSend ->
 * resolveSendRecipients, and (b) the script: the fake base -> runSendSms with OPEN on LIVE (so validation passes every valid number),
 * reading who Quo was asked to text. Both must agree on ok/reason and on the exact set of numbers.
 */
describe('app and script pick the same recipients (design section 8, Job A item 4)', () => {
  function appClient(w: World) {
    const e = { AIRTABLE_PAT: 'patFAKEparity.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production', AIRTABLE_BASE_ID: LIVE.baseId };
    const fetchImpl = vi.fn(async (url: string) => {
      const u = new URL(url);
      const st = /tblDemoYbCKcAQWGf\/(rec\w{14})$/.exec(u.pathname);
      if (st) {
        const s = w.students.find((x) => x.id === st[1]);
        if (!s) return new Response('{"error":"NOT_FOUND"}', { status: 404 });
        const fields: Record<string, string[]> = {};
        if (s.g1.length) fields.fldDemonUmkYYivIQ = s.g1;
        if (s.g2.length) fields.fldDemobmGqXotVHR = s.g2;
        return new Response(JSON.stringify({ id: s.id, fields }), { status: 200 });
      }
      const g = /tblDemoYzEzPfdHry\/(rec\w{14})$/.exec(u.pathname);
      if (g) {
        const x = w.guardians.find((y) => y.id === g[1]);
        if (!x || (w.missing || []).includes(x.id)) return new Response('{"error":"NOT_FOUND"}', { status: 404 });
        return new Response(JSON.stringify({ id: x.id, fields: x.phone ? { fldDemoLGGfDkUdCu: x.phone } : {} }), { status: 200 });
      }
      return new Response('{"records":[]}', { status: 200 });
    });
    return createAirtableClient(loadSecureConfig(e), { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  }
  const sorted = (a: string[]) => [...a].sort();
  const cases: [string, World, string, string[]?][] = [
    ['one per slot, G1', W1, 'Guardian 1'],
    ['one per slot, G2', W1, 'Guardian 2'],
    ['one per slot, Both', W1, 'Both'],
    ['two guardian_1 records, G1', { students: [{ id: sid(1), g1: [gid('A'), gid('C')], g2: [gid('B')] }], guardians: [{ id: gid('A'), phone: N(1) }, { id: gid('C'), phone: N(3) }, { id: gid('B'), phone: N(2) }] }, 'Guardian 1'],
    ['two guardian_1 records, G2', { students: [{ id: sid(1), g1: [gid('A'), gid('C')], g2: [gid('B')] }], guardians: [{ id: gid('A'), phone: N(1) }, { id: gid('C'), phone: N(3) }, { id: gid('B'), phone: N(2) }] }, 'Guardian 2'],
    ['two guardian_1 records, Both', { students: [{ id: sid(1), g1: [gid('A'), gid('C')], g2: [gid('B')] }], guardians: [{ id: gid('A'), phone: N(1) }, { id: gid('C'), phone: N(3) }, { id: gid('B'), phone: N(2) }] }, 'Both'],
    ['same person in both slots, G2', { students: [{ id: sid(1), g1: [gid('A')], g2: [gid('A')] }], guardians: [{ id: gid('A'), phone: N(1) }] }, 'Guardian 2'],
    ['same person in both slots, Both', { students: [{ id: sid(1), g1: [gid('A')], g2: [gid('A')] }], guardians: [{ id: gid('A'), phone: N(1) }] }, 'Both'],
    ['two records, one number, Both', { students: [{ id: sid(1), g1: [gid('A')], g2: [gid('B')] }], guardians: [{ id: gid('A'), phone: N(1) }, { id: gid('B'), phone: '808.555.0101' }] }, 'Both'],
    ['unreadable guardian_1, G1', { ...W1, missing: [gid('A')] }, 'Guardian 1'],
    ['unreadable guardian_1, Both', { ...W1, missing: [gid('A')] }, 'Both'],
    ['unreadable guardian_1, G2', { ...W1, missing: [gid('A')] }, 'Guardian 2'],
    ['empty guardian_2 slot, Both', { students: [{ id: sid(1), g1: [gid('A')], g2: [] }], guardians: [{ id: gid('A'), phone: N(1) }] }, 'Both'],
    ['empty guardian_2 slot, G2', { students: [{ id: sid(1), g1: [gid('A')], g2: [] }], guardians: [{ id: gid('A'), phone: N(1) }] }, 'Guardian 2'],
    ['2 + 2, Both', { students: [{ id: sid(1), g1: [gid('A'), gid('C')], g2: [gid('B'), gid('D')] }], guardians: [1, 2, 3, 4].map((k) => ({ id: gid('ABCD'[k - 1]), phone: N(k) })) }, 'Both'],
    ['two students, Both', { students: [{ id: sid(1), g1: [gid('A')], g2: [gid('B')] }, { id: sid(2), g1: [gid('C')], g2: [gid('A')] }], guardians: [{ id: gid('A'), phone: N(1) }, { id: gid('B'), phone: N(2) }, { id: gid('C'), phone: N(3) }] }, 'Both'],
    ['no student', { students: [], guardians: [] }, 'Guardian 1'],
    ['six students', { students: [1, 2, 3, 4, 5, 6].map((k) => ({ id: sid(k), g1: [gid('A')], g2: [] })), guardians: [{ id: gid('A'), phone: N(1) }] }, 'Guardian 1'],
    ['L4: eleven guardian_1 records, G1', { students: [{ id: sid(1), g1: Array.from({ length: 11 }, (_, k) => gid(`M${k}`)), g2: [] }], guardians: Array.from({ length: 11 }, (_, k) => ({ id: gid(`M${k}`), phone: N(10 + k) })) }, 'Guardian 1'],
    ['L4: ten guardian_1 records, G1', { students: [{ id: sid(1), g1: Array.from({ length: 10 }, (_, k) => gid(`M${k}`)), g2: [] }], guardians: Array.from({ length: 10 }, (_, k) => ({ id: gid(`M${k}`), phone: N(10 + k) })) }, 'Guardian 1'],
  ];
  for (const [name, w, recipient] of cases) {
    it(name, async () => {
      const app = await resolveSendRecipients(appClient(w), w.students.map((s) => s.id), recipient);
      const appView = app.ok ? { ok: true, numbers: sorted(app.recipients.map((r: { phone: string }) => appE164(r.phone))) } : { ok: false, reason: app.reason };
      const script = await run(w, { recipient, allow: 'OPEN' });
      const scriptView = script.res.result === 'sent' ? { ok: true, numbers: sorted(script.sentTo) } : { ok: false, reason: script.res.reason };
      expect(scriptView).toEqual(appView);
    });
  }
});

describe('app: both Send option names', () => {
  it('actionItemWriteKind accepts "Send Now" and "Yes, send now", nothing else', () => {
    const F = ACTION_ITEMS_LIVE.fields as Record<string, string>;
    const b = (v: string) => ({ fields: { [F.proposedRecipient]: 'Both', [F.sendSms]: v }, typecast: false });
    expect(actionItemWriteKind(b('Send Now'), ACTION_ITEMS_LIVE)).toBe('send');
    expect(actionItemWriteKind(b('Yes, send now'), ACTION_ITEMS_LIVE)).toBe('send');
    for (const v of ['Sent', core.SENDING, core.BLOCKED, 'send now', core.SCHEDULED_AFTER_AUDIT, core.RETRY_CHECKED]) expect(actionItemWriteKind(b(v), ACTION_ITEMS_LIVE), v).toBeNull();
  });
  it('detail wording for every state, old and new names, never a number', () => {
    expect(sendStateText(null)).toBeNull();
    expect(sendStateText('Send Now', { recipient: 'Both' })?.text).toBe('Send requested (Both)');
    expect(sendStateText('Yes, send now', { recipient: 'Both' })?.text).toBe('Send requested (Both)');
    expect(sendStateText('(Sending or failed)')?.text).toMatch(/^Sending\. If this stays, it may have gone out: check the SMS send log/);
    expect(sendStateText(core.SENDING)?.tone).toBe('warn');
    expect(sendStateText('Sent', { sentAt: '2026-11-30T21:05:00.000Z' })?.text).toBe('Sent Nov 30, 11:05 AM HST');
    expect(sendStateText(core.ERROR_NO_NUMBER)?.text).toMatch(/no phone number on file/);
    expect(sendStateText(core.ERROR_BAD_NUMBER)?.text).toMatch(/isn't valid/);
    expect(sendStateText(core.BLOCKED)?.text).toMatch(/not on the test list/);
    expect(sendStateText(core.HELD)?.text).toMatch(/conversation moved on/);
    expect(sendStateText(core.NOT_SENT)?.text).toMatch(/^Not sent: nothing went to anyone/);
    expect(sendStateText(core.RETRY_CHECKED, { recipient: 'Both' })?.text).toBe('Retry requested (Both): Quo was checked; only guardians who did not get the text will get it.');
    expect(sendStateText(core.PARTIAL, { recipient: 'Both' })?.text).toMatch(/^Partly sent \(Both\): some guardians got the text/);
    for (const v of [core.NOT_SENT, core.PARTIAL, core.SENDING]) expect(sendStateText(v)?.text, v).not.toMatch(/\d{3}/);
    expect(sendStateText(core.SCHEDULED_AFTER_AUDIT)?.text).toMatch(/^Scheduled: sends at the scheduled time/);
    expect(sendStateText(core.SCHEDULED_AFTER_AUDIT, { scheduledAt: '2026-12-01T19:00:00.000Z' })?.text).toBe("Scheduled: sends Dec 1, 9:00 AM HST if the conversation hasn't moved on");
  });
});

describe('GDB-29: the sender never texts a guardian marked needs_verification', () => {
  const VF = 'fldDemoitLbPNQfyd';
  const SEC = secrets(`${N(1)},${N(2)},${N(3)}`);
  const W = (nvA: unknown, nvC: unknown = undefined, nvB: unknown = undefined): World => ({ students: [{ id: sid(1), g1: [gid('A'), gid('C')], g2: [gid('B')] }],
    guardians: [{ id: gid('A'), phone: N(1), nv: nvA }, { id: gid('C'), phone: N(3), nv: nvC }, { id: gid('B'), phone: N(2), nv: nvB }] });
  it('the field id is per site: TEST has it, LIVE has none yet (no gate) and is configurable', () => {
    expect(core.NEEDS_VERIFICATION_FIELDS).toEqual({ live: null, test: VF });
    expect(TEST.needsVerification).toBe(VF);
    expect(LIVE.needsVerification).toBeNull();
    expect(Object.values(TEST.fields)).not.toContain(VF); // never read or written on Action Items
  });
  it('the rule mirrors the app gate ON: unticked/false = verified; ticked or any other value = unverified; field missing = unverified', () => {
    for (const v of [null, undefined, false]) expect(core.guardianUnverified(v, true), String(v)).toBe(false);
    for (const v of [true, 'yes', 1, {}]) expect(core.guardianUnverified(v, true), String(v)).toBe(true);
    expect(core.guardianUnverified(null, false)).toBe(true);
  });
  it('mixed slot (TEST): texts only the verified guardian_1 and logs the other as unverified, not texted', async () => {
    const r = await run(W(true), { site: TEST, recipient: 'Guardian 1', sec: SEC });
    expect(r.sentTo).toEqual([N(3)]);
    expect(r.res.result).toBe('sent');
    expect(r.last[TEST.fields.sendSms]).toEqual({ name: core.SENT });
    const log = String(r.last[LOG_FIELD]);
    expect(log).toMatch(new RegExp(`not texted run \\w+: Guardian 1 guardian ${gid('A')} needs verification \\(unverified, not texted\\)`));
    expect(log).toMatch(/1 of 1 guardian\(s\) have the text/);
    for (const t of [...r.logs, JSON.stringify(r.writes)]) expect(t).not.toMatch(TEN);
  });
  it('Both with one unverified: texts the other two; all verified: texts everyone', async () => {
    expect((await run(W(true), { site: TEST, recipient: 'Both', sec: SEC })).sentTo).toEqual([N(3), N(2)]);
    expect((await run(W(false), { site: TEST, recipient: 'Both', sec: SEC })).sentTo).toEqual([N(1), N(3), N(2)]);
  });
  it('the unverified guardian needs no allowlisted or valid number (never texted); the verified ones still do', async () => {
    const w = W(true);
    w.guardians[0].phone = '555-0199'; // bad number on the unverified record
    expect((await run(w, { site: TEST, recipient: 'Guardian 1', sec: secrets(N(3)) })).sentTo).toEqual([N(3)]);
    const blocked = await run(W(true), { site: TEST, recipient: 'Both', sec: secrets(N(3)) }); // Guardian 2 (verified) not listed
    expect(blocked.sentTo).toEqual([]);
    expect(blocked.last[TEST.fields.sendSms]).toEqual({ name: core.BLOCKED });
  });
  it('a verified record sharing the unverified guardian\'s number is not texted either', async () => {
    const w = W(true);
    w.guardians[1].phone = '(808) 555-0101'; // same number as the unverified A
    expect((await run(w, { site: TEST, recipient: 'Both', sec: SEC })).sentTo).toEqual([N(2)]);
  });
  it('every picked guardian unverified -> nothing sent, "Error - Not sent (see log)"', async () => {
    const r = await run(W(true, true, false), { site: TEST, recipient: 'Guardian 1', sec: SEC });
    expect(r.sentTo).toEqual([]);
    expect(r.q.gets).toHaveLength(0);
    expect(r.res).toMatchObject({ result: 'not_sent', reason: 'all_unverified' });
    expect(r.last[TEST.fields.sendSms]).toEqual({ name: core.NOT_SENT });
    expect(String(r.last[LOG_FIELD])).toContain('not sent (all_unverified)');
  });
  it('an odd value fails closed; a TEST base without the field -> everyone unverified, nothing sent', async () => {
    expect((await run(W('yes'), { site: TEST, recipient: 'Guardian 1', sec: SEC })).sentTo).toEqual([N(3)]);
    const nofield = await run(W(undefined), { site: TEST, recipient: 'Both', sec: SEC, nvField: false });
    expect(nofield.sentTo).toEqual([]);
    expect(nofield.res.reason).toBe('all_unverified');
  });
  it('LIVE (no field configured): nobody is gated, the old behavior', async () => {
    const w = W(true);
    expect((await run(w, { site: LIVE, recipient: 'Both', sec: SEC })).sentTo).toEqual([N(1), N(3), N(2)]);
  });
  it('resolveRecipients without unverified marks (the app\'s Send check) is unchanged', () => {
    const data = { students: [{ id: sid(1), ok: true, g1: [gid('A')], g2: [gid('B')] }], guardians: { [gid('A')]: { ok: true, phone: N(1) }, [gid('B')]: { ok: true, phone: N(2) } } };
    expect(core.resolveRecipients(data, 'Both')).toEqual({ ok: true, recipients: [{ id: gid('A'), slots: ['Guardian 1'], phone: N(1) }, { id: gid('B'), slots: ['Guardian 2'], phone: N(2) }], skipped: [] });
  });
  it('the generated paste-ready file carries the rule (TEST run end to end)', async () => {
    const { base } = scriptBase(W(true), { site: TEST, recipient: 'Guardian 1' });
    const q = quo();
    const { outputs } = await runGenerated(base, inputOf(SEC), q.fetchImpl);
    expect(outputs.result).toBe('sent');
    expect(q.calls.map((c) => c.body.to[0])).toEqual([N(3)]);
  });
});
