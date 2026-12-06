/** @vitest-environment happy-dom */
// v1.14.68 (queue F): Gemini's LIVE-readiness review of main..test (v1.14.54 to v1.14.65). One test (or more) per HIGH and MED fix,
// plus the LOW ones. Mock API, fake Airtable, made-up coaches and students; nothing calls out.
// @ts-expect-error plain .mjs server module
import { PROFILES } from '../server/config.mjs';
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ret = vi.hoisted(() => ({ rows: [] as unknown[], events: new Map<string, unknown[]>() }));
vi.mock('../src/state/retention', async (orig) => {
  const real = await orig<typeof import('../src/state/retention')>();
  const { signal } = await import('@preact/signals');
  const students = signal<unknown>(null);
  return {
    ...real,
    loadRetention: vi.fn(async () => { students.value = { today: '2026-11-27', students: [], enrollments: [] }; }),
    retentionStudents: students,
    retentionRows: { get value() { return ret.rows; } },
    retentionMerged: { get value() { return { events: ret.events }; } },
    retentionDone: signal({}),
  };
});

import { api } from '../src/api';
import { clockAskPerson, clockNotice, clockNoticeOwner, showClockNotice } from '../src/state/clockNotice';
import { clearSessionsOnLock } from '../src/state/lockCleanup';
import { actionItems } from '../src/state/actionItems';
import { adminHubOpen } from '../src/state/adminHub';
import { clockInChoices, editClockTime } from '../src/state/payrollClock';
import { ClockNoticePopup, ClockTimePicker } from '../src/ui/ClockNotice';
import { reviewerSession } from '../src/state/review';
import { elevation } from '../src/state/store';
import { officeStatus } from '../src/state/office';
import { finishPersonalAsk, personalPinAsk } from '../src/state/personal';
import { editText, messages, messagesOpen, type ProposedMessage } from '../src/state/messages';
import { isHandRewritten, newWordShare } from '../src/domain/handEdit';
import { MessagesSheet } from '../src/ui/Messages';
import { purchaseButtonOn } from '../src/state/purchaseGate';
import { evalNoteRequestId } from '../src/ui/ClassEvaluation';
import { queueWeekAbsences } from '../src/state/weekAbsences';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createPayrollRoutes, PAYROLL_ERROR_TEXT } from '../server/payrollClock.mjs';

let host: HTMLDivElement | null = null;
const tick = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (node: preact.VNode<any>) => // eslint-disable-line @typescript-eslint/no-explicit-any
  { host = document.createElement('div'); document.body.appendChild(host); await act(async () => render(node, host!)); await tick(); return host; };
const coachA = { coach: { key: 'gabe', label: 'Head Coach Gabe', first: 'Gabe', title: 'Head Coach', head: true }, token: 'demo-reviewer-gabe' };
const shiftNow = () => ({ id: 'sh-a', inAt: new Date(Math.floor((Date.now() - 30 * 60_000) / 300_000) * 300_000).toISOString(), outAt: null, payType: 'Standard', status: 'open' }) as never;
afterEach(async () => {
  if (host) { await act(async () => render(null, host!)); host.remove(); host = null; }
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  clockNotice.value = null; clockNoticeOwner.value = null; clockAskPerson.value = null;
  reviewerSession.value = null; elevation.value = null; officeStatus.value = null; messages.value = []; messagesOpen.value = false;
  if (personalPinAsk.value) finishPersonalAsk(null);
  try { localStorage.clear(); } catch { /* */ }
  document.body.innerHTML = '';
});

describe('HIGH-1: a clock proof never outlives its notice', () => {
  it('closing the notice clears its owner and proof', async () => {
    showClockNotice({ kind: 'in', name: 'Gabe', shift: shiftNow(), month: '2026-11' } as never, 'gabe', coachA);
    expect(clockNoticeOwner.value?.person?.token).toBe('demo-reviewer-gabe');
    const root = await mount(h(ClockNoticePopup, {}));
    await act(async () => [...root.querySelectorAll('button')].find((b) => b.textContent === 'Done')!.click());
    await tick();
    expect(clockNotice.value).toBeNull();
    expect(clockNoticeOwner.value).toBeNull();
  });
  it('a lock clears the clock proofs, the Action Items list and the Admin sheet', () => {
    clockNoticeOwner.value = { key: 'gabe', person: coachA };
    clockAskPerson.value = coachA;
    actionItems.value = [{ id: 'recDemolnJaOeXWwl' } as never];
    adminHubOpen.value = true;
    clearSessionsOnLock();
    expect(clockNoticeOwner.value).toBeNull();
    expect(clockAskPerson.value).toBeNull();
    expect(actionItems.value).toBeNull();
    expect(adminHubOpen.value).toBe(false);
  });
  it('Coach B\'s My hours edit never uses Coach A\'s token, even with a stale owner left behind', async () => {
    officeStatus.value = { enabled: true, payrollClock: true, clockV2: true } as never;
    clockNoticeOwner.value = { key: 'gabe', person: coachA }; // stale: no notice open
    const expiresAt = Date.now() + 60_000;
    reviewerSession.value = { token: 'demo-reviewer-milo', expiresAt, reviewer: { key: 'milo', label: 'Coach Milo', first: 'Milo', title: 'Coach', head: false } };
    const clock = vi.spyOn(api, 'payrollClock').mockResolvedValue({ open: null, shifts: [], month: '2026-11' } as never);
    expect(await editClockTime(shiftNow(), '2026-11', 'in', '09:00', 'hours')).toBe(true);
    expect(clock.mock.calls[0][1]).toBe('demo-reviewer-milo');
    // from the notice, but the notice is closed: the stale owner is ignored too
    expect(await editClockTime(shiftNow(), '2026-11', 'in', '09:00', 'notice')).toBe(true);
    expect(clock.mock.calls[1][1]).toBe('demo-reviewer-milo');
  });
  it('My hours passes from="hours" to the time picker', () => {
    expect(readFileSync('src/ui/PayrollClock.tsx', 'utf8')).toContain('from="hours"');
  });
});

describe('MED-1: unhide as make-up = Present AND not Absent', () => {
  it('one PATCH: detail Make-up, present true, absent false', async () => {
    const e = { AIRTABLE_PAT: 'patFAKEunhide1468.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', AIRTABLE_BASE_ID: PROFILES.test.baseId };
    const cfg = loadSecureConfig(e);
    const bodies: { fields: Record<string, unknown> }[] = [];
    const fetchImpl = async (_u: string, init: { body?: string }) => { bodies.push(JSON.parse(init.body!)); return new Response(JSON.stringify({ id: 'recDemoCECyvsZdPY', fields: {} }), { status: 200 }); };
    const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
    await client.unhideAsMakeup('recDemoCECyvsZdPY');
    expect(bodies).toHaveLength(1);
    expect(bodies[0].fields).toMatchObject({ fldDemoRJZCnyniBR: true, fldDemokyOGSvrdpy: false });
  });
});

describe('MED-2: a clock-in set for later (up to +1 hr)', () => {
  it('"Now" never rounds into the future', () => {
    const t = Date.parse('2026-11-27T20:03:00Z'); // 2:57 past the step: rounding to nearest would give 20:05
    expect(Date.parse(clockInChoices(t).defaultAt)).toBeLessThanOrEqual(t);
  });
  it('server: clock out before the planned start = clear "not started"; the start may be corrected up to 1 hr ahead; a future clock-out is refused', async () => {
    const { memoryStore } = await import('../server/secure.mjs' as string);
    const { zonedToMs } = await import('../server/payrollClock.mjs' as string);
    const at = (t: string) => zonedToMs('2026-11-23', t, 'Pacific/Honolulu');
    let now = at('15:03');
    const coach = { key: 'milo', first: 'Milo', title: 'Coach' };
    const routes = createPayrollRoutes({ timezone: 'Pacific/Honolulu', clockV2: true, payrollClock: true }, {
      store: memoryStore(), now: () => now, getSchedule: vi.fn(async () => [{ start: at('16:00'), end: at('17:00') }]), effectiveCoaches: async () => ({ list: [coach] }),
      lockout: { fail: vi.fn() }, verifyPin: () => true, parsePinHash: () => null, effectivePins: async () => ({ admin: {} }), syncShift: vi.fn(async () => ({ status: 'off' })),
    });
    const inRes = await routes.clock(coach, { action: 'in', requestId: 'req_in_0001', inAt: new Date(at('16:00')).toISOString() }); // ~1 hr ahead
    expect(inRes.status).toBe(200);
    const out = await routes.clock(coach, { action: 'out', requestId: 'req_out_0001' });
    expect(out).toMatchObject({ status: 409, error: 'not_started' });
    expect(PAYROLL_ERROR_TEXT.not_started).toMatch(/has not started yet/);
    const id = inRes.body.open.id;
    expect((await routes.clock(coach, { action: 'edit', requestId: 'req_ed_0001', month: '2026-11', shiftId: id, field: 'in', time: '15:55' })).status).toBe(200); // still ahead: allowed
    expect((await routes.clock(coach, { action: 'edit', requestId: 'req_ed_0002', month: '2026-11', shiftId: id, field: 'in', time: '16:30' })).status).toBe(400); // over 1 hr ahead
    now = at('16:40'); // the shift has started
    expect((await routes.clock(coach, { action: 'out', requestId: 'req_out_0002' })).status).toBe(200);
    const done = (await routes.me(coach)).shifts.find((x: { id: string }) => x.id === id);
    expect((await routes.clock(coach, { action: 'edit', requestId: 'req_ed_0003', month: '2026-11', shiftId: done.id, field: 'out', time: '16:50' })).status).toBe(400); // a future clock-out
  });
  it('the time picker keeps a planned start (up to +1 hr) for "in"; never offers a future time for "out"', async () => {
    const step = 300_000;
    const future = new Date(Math.floor((Date.now() + 40 * 60_000) / step) * step).toISOString();
    const shift = { id: 'sh-f', inAt: future, outAt: null, payType: 'Standard', status: 'open' } as never;
    const root = await mount(h(ClockTimePicker, { shift, month: '2026-11', field: 'in', onSaved: () => {} }));
    const sel = root.querySelector<HTMLSelectElement>('select')!;
    const hhmm = new Date(future).toLocaleTimeString('en-GB', { timeZone: 'Pacific/Honolulu', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    if (new Date(future).toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10)) expect(sel.value).toBe(hhmm);
    await act(async () => render(null, root));
    const outShift = { id: 'sh-o', inAt: new Date(Date.now() - 3600_000).toISOString(), outAt: new Date(Date.now() - 600_000).toISOString(), payType: 'Standard', status: 'closed' } as never;
    await act(async () => render(h(ClockTimePicker, { shift: outShift, month: '2026-11', field: 'out', onSaved: () => {} }), root));
    const nowHm = new Date().toLocaleTimeString('en-GB', { timeZone: 'Pacific/Honolulu', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    expect([...root.querySelectorAll('option')].every((o) => o.value <= nowHm)).toBe(true);
  });
});

const card = (over: Partial<ProposedMessage> = {}): ProposedMessage => ({
  id: 'm1', kind: 'why-absent', rowId: 'recDemoCECyvsZdPY', studentName: 'Sample Kid', classLabel: 'Mon 3:10pm Mini Ninjas', date: '2026-11-23',
  guardianName: 'Pat Guardian', guardianPhone: '+18085550100', text: 'Aloha Pat, we missed Sample today. Is everything alright?', prevText: null,
  status: 'approved', createdAt: Date.now(), note: '', approvedAt: new Date().toISOString(), ...over,
}) as ProposedMessage;

describe('MED-3: a reply never leaves without the sign-off', () => {
  it('nobody known: Copy reply asks who you are first; cancel copies nothing; with the PIN it copies the signed reply', async () => {
    messages.value = [card()];
    messagesOpen.value = true;
    const write = vi.fn(async (_t: string) => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    const root = await mount(h(MessagesSheet, {}));
    await act(async () => root.querySelector<HTMLButtonElement>('[data-testid=msg-copy-reply]')!.click());
    await tick();
    expect(personalPinAsk.value?.why).toBe('to sign the reply with your name');
    await act(async () => finishPersonalAsk(null));
    await tick();
    expect(write).not.toHaveBeenCalled();
    await act(async () => root.querySelector<HTMLButtonElement>('[data-testid=msg-copy-reply]')!.click());
    await tick();
    reviewerSession.value = { token: 'demo-reviewer-milo', expiresAt: Date.now() + 60_000, reviewer: { key: 'milo', label: 'Coach Milo', first: 'Milo', title: 'Coach', head: false } };
    await act(async () => finishPersonalAsk({ key: 'milo', label: 'Coach Milo', first: 'Milo', title: 'Coach', head: false }));
    await tick();
    expect(write).toHaveBeenCalledWith('Aloha Pat, we missed Sample today. Is everything alright?\nAloha, Coach Milo (drafted with some AI help)');
  });
  it('the Action Items detail does the same', () => {
    const src = readFileSync('src/ui/ActionItems.tsx', 'utf8');
    expect(src).toContain("const me = await requirePersonalCoach('to sign the reply with your name');");
  });
});

describe('MED-4: the AI-help note stays unless the coach really rewrote it', () => {
  const ai = 'Aloha Pat, we missed Sample in Mini Ninjas today! Hope all is well. Will we see her back on the mats next week?';
  it('one keystroke, a typo fix, shortening or a few added words keep the note; a real rewrite drops it', () => {
    expect(isHandRewritten(ai, ai + '!')).toBe(false);
    expect(isHandRewritten(ai, ai.replace('Hope', 'Hoep'))).toBe(false);
    expect(isHandRewritten(ai, 'Aloha Pat, we missed Sample today!')).toBe(false);
    expect(isHandRewritten(ai, ai + ' Mahalo for letting us know.')).toBe(false);
    expect(isHandRewritten(ai, 'Hi Pat, quick question: is Sample still doing the Tuesday class, or should I move her spot?')).toBe(true);
    expect(newWordShare(ai, `${ai}\nAloha, Coach Milo (drafted with some AI help)`)).toBe(0); // the sign-off line is ignored
  });
  it('editText: a single-character edit keeps it AI-signed; the base is the last AI version', () => {
    messages.value = [card({ status: 'proposed' })];
    editText('m1', 'Aloha Pat, we missed Sample today. Is everything alright?!');
    expect(messages.value[0].handEdited).toBe(false);
    expect(messages.value[0].aiText).toBe('Aloha Pat, we missed Sample today. Is everything alright?');
    editText('m1', 'Hi Pat, can you call me back when you get a minute? Thanks so much.');
    expect(messages.value[0].handEdited).toBe(true);
  });
});

describe('MED-5: week absence drafts are queued once', () => {
  it('opening Messages again, or after the card was cleared, never queues the same absence twice', async () => {
    elevation.value = { token: 'fixture-coach', role: 'coach', gymId: 'demo', expiresAt: Date.now() + 60_000 };
    officeStatus.value = { enabled: true, retention: true } as never;
    vi.spyOn(api, 'getRetentionGuardiansBatch').mockResolvedValue({});
    ret.rows = [{ signals: { pausedNow: false, lastPresent: '2026-11-18', missedSinceLast: 2, student: { id: 'recDemoToVcDoAwpu', name: 'Sample Kid', first: 'Sample' } }, concerns: [] }];
    ret.events = new Map([['recDemoToVcDoAwpu', [['2026-11-24', 'r', 0, 1], ['2026-11-26', 'r', 0, 1]]]]); // v1.14.72: marked Absent
    const domain = await import('../src/domain/retention');
    vi.spyOn(domain, 'checkinDraft').mockReturnValue('Aloha! We missed Sample this week.');
    expect(await queueWeekAbsences('2026-11-27')).toBe(1);
    expect(await queueWeekAbsences('2026-11-27')).toBe(0);
    messages.value = []; // cleared / sent and removed
    expect(await queueWeekAbsences('2026-11-27')).toBe(0);
    // an absence card from "Mark attendance completed" for the same student (by name) also counts
    localStorage.clear();
    messages.value = [card({ kind: 'absence-checkin', studentName: 'Sample Kid', date: '2026-11-26', status: 'proposed' })];
    expect(await queueWeekAbsences('2026-11-27')).toBe(0);
  });
});

describe('MED-6: Purchase only in Coach Mode', () => {
  it('purchasing on but Student Mode: no Purchase button', () => {
    officeStatus.value = { enabled: true, purchases: true } as never;
    expect(purchaseButtonOn.value).toBe(false);
    expect(readFileSync('src/ui/AttendanceViews.tsx', 'utf8')).not.toMatch(/purchasingOn/);
    expect(readFileSync('src/ui/CoachView.tsx', 'utf8')).not.toMatch(/purchasingOn/);
  });
});

describe('LOW', () => {
  it('ClassEvaluation note retry key: two different notes of the same length on the same row and day differ; the same note repeats', () => {
    expect(evalNoteRequestId('recDemoCECyvsZdPY', '2026-11-27', 'Great focus')).not.toBe(evalNoteRequestId('recDemoCECyvsZdPY', '2026-11-27', 'Needs focus'));
    expect(evalNoteRequestId('recDemoCECyvsZdPY', '2026-11-27', 'Great focus')).toBe(evalNoteRequestId('recDemoCECyvsZdPY', '2026-11-27', 'Great focus'));
    expect(readFileSync('src/ui/ClassEvaluation.tsx', 'utf8')).not.toContain('${more.length}');
  });
  it('package-lock.json carries the same version as package.json', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
    expect(lock.version).toBe(pkg.version);
    expect(lock.packages[''].version).toBe(pkg.version);
  });
});
