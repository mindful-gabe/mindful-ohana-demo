/** @vitest-environment happy-dom */
// v1.9.1 on the iPad: retention rules, check-ins to the coach review queue, Office writes flag.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkinDraft, concernsOf, mergeWindows, promotionNoteFor, readinessOf, signalsOf, RETENTION_RULES } from '../src/domain/retention';
import { addDays } from '../src/domain/dates';
import { demoRetentionStudents, demoRetentionWindow } from '../src/api/mock/retentionFixtures';
import { api, type RetentionEnrollment, type RetentionEvent, type RetentionStudent } from '../src/api';
import { messages } from '../src/state/messages';
import { elevation } from '../src/state/store';
import * as office from '../src/state/office';
import * as ret from '../src/state/retention';

const TODAY = '2026-11-18';
const S1 = 'recDemoMXgBIUFiFg';
const CLS = 'recDemoMrGGgLEIUA';

const student = (over: Partial<RetentionStudent> = {}): RetentionStudent => ({ id: 'recS', name: 'Lani Test', firstName: 'Lani', gender: 'Female', rank: null, age: '8yrs', presents60: 6, lastPromotion: null, startedOn: '2025-01-01', active: true, ...over });
/** Weekly regular classes going back `weeks` from yesterday; attended(i) with i = 0 for the most recent. */
const weekly = (weeks: number, attended: (i: number) => boolean, from = addDays(TODAY, -2)): RetentionEvent[] =>
  Array.from({ length: weeks }, (_, i) => [addDays(from, -7 * i), 'r', attended(i) ? 1 : 0, attended(i) ? 0 : 1, CLS] as RetentionEvent).reverse();

describe('§35 domain: who we are concerned about', () => {
  it('a once-a-week student who missed ONE class (14 days) is not flagged yet; two missed is', () => {
    const one = signalsOf(student(), [], weekly(8, (i) => i !== 0), TODAY);
    expect([one.daysSince, one.missedSinceLast]).toEqual([9, 1]);
    const ev14 = weekly(8, (i) => i !== 0, addDays(TODAY, -7));
    const s14 = signalsOf(student(), [], ev14, TODAY);
    expect([s14.daysSince, s14.missedSinceLast]).toEqual([14, 1]);
    expect(concernsOf(s14, TODAY).map((c) => c.kind)).not.toContain('no-class');
  });
  it('no class in 14+ days (with a scheduled class missed)', () => {
    const ev = weekly(8, (i) => i >= 3);
    const s = signalsOf(student(), [], ev, TODAY);
    expect(s.daysSince).toBe(23);
    const c = concernsOf(s, TODAY);
    expect(c).toEqual([expect.objectContaining({ kind: 'no-class', why: '23 days since the last class' })]);
  });
  it('dropping: the last 4 weeks are 30+ points below the 4 weeks before', () => {
    const ev = weekly(8, (i) => i >= 4 || i === 0);
    const s = signalsOf(student(), [], ev, TODAY);
    expect([s.recent.percent, s.prior.percent]).toEqual([25, 100]);
    expect(concernsOf(s, TODAY).map((c) => c.kind)).toEqual(['dropping']);
    expect(concernsOf(signalsOf(student({ startedOn: addDays(TODAY, -20) }), [], ev, TODAY), TODAY)).toEqual([]); // new students: not "dropping"
    expect(concernsOf(signalsOf(student(), [], weekly(8, () => true), TODAY), TODAY)).toEqual([]);
  });
  it('paused: never "no class"; on the list only when the pause ends within 14 days', () => {
    const enr = (pauseEnd: string): RetentionEnrollment => ({ id: 'recE', studentId: 'recS', classId: CLS, className: 'Mon 3:10pm Mini Ninjas', status: 'Enrolled! - Paused', paused: true, firstDay: null, lastDay: null, pauseStart: '2026-11-01', pauseEnd, current: true });
    const ev = weekly(8, (i) => i >= 3);
    const soon = concernsOf(signalsOf(student(), [enr('2026-11-25')], ev, TODAY), TODAY);
    expect(soon).toEqual([expect.objectContaining({ kind: 'pause-return', why: 'Pause ends in 7 days', className: 'Mon 3:10pm Mini Ninjas' })]);
    expect(concernsOf(signalsOf(student(), [enr('2027-01-10')], ev, TODAY), TODAY)).toEqual([]);
  });
  it('warm check-in drafts: Aloha, the guardian, pronouns only from gender, the team sign-off; no auto-send', () => {
    const s = signalsOf(student(), [], weekly(8, (i) => i >= 3), TODAY);
    const t = checkinDraft(s, concernsOf(s, TODAY)[0], 'Leah Test', TODAY);
    expect(t).toMatch(/^Aloha Leah! We've been missing Lani on the mats\. .* her last class.*Mahalo! - Mindful Martial Arts team$/);
    const k = signalsOf(student({ gender: null, firstName: 'Kai' }), [], weekly(8, (i) => i >= 4 || i === 0), TODAY);
    const d = checkinDraft(k, concernsOf(k, TODAY)[0], null, TODAY);
    expect(d).toContain('Aloha there!');
    expect(d).not.toMatch(/\b(he|she|him|her)\b/);
    const enr: RetentionEnrollment = { id: 'recE', studentId: 'recS', classId: CLS, className: 'Mon 3:10pm Mini Ninjas', status: 'Enrolled! - Paused', paused: true, firstDay: null, lastDay: null, pauseStart: null, pauseEnd: '2026-11-19', current: true };
    const p = signalsOf(student({ gender: 'Male', firstName: 'Noa' }), [enr], [], TODAY);
    expect(checkinDraft(p, concernsOf(p, TODAY)[0], 'Pua', TODAY)).toBe("Aloha Pua! Noa's pause ends tomorrow, and we're excited to have him back on the mats in Mon 3:10pm Mini Ninjas. If anything has changed with your schedule, just reply here and we'll help. Mahalo! - Mindful Martial Arts team");
  });
});

describe('§35 domain: belt / stripe readiness hints', () => {
  it('kids: a hint after 12 classes and 6+ weeks since the last promotion; "soon" within 3 classes', () => {
    const ev = weekly(26, () => true).concat(weekly(26, () => true, addDays(TODAY, -5)));
    const r = readinessOf(student({ lastPromotion: addDays(TODAY, -60) }), ev, TODAY, { from: addDays(TODAY, -179) });
    expect(r).toMatchObject({ level: 'ready', classesSince: 17, atLeast: false, sinceLabel: 'last promotion', weeksSince: 8 });
    expect(r.hint).toBe('17 classes since the last promotion (8 wks). Worth a stripe check?');
    expect(readinessOf(student({ lastPromotion: addDays(TODAY, -35) }), ev, TODAY).level).toBe('soon');
    expect(readinessOf(student({ lastPromotion: addDays(TODAY, -14) }), ev, TODAY).level).toBe('not-yet');
  });
  it('adults use their own (slower) numbers; no promotion date falls back to the start date; none = unknown', () => {
    const ev = weekly(26, () => true).concat(weekly(26, () => true, addDays(TODAY, -5)));
    expect(readinessOf(student({ age: '34yrs', lastPromotion: addDays(TODAY, -60) }), ev, TODAY).rule).toEqual(RETENTION_RULES.adults);
    expect(readinessOf(student({ age: '34yrs', lastPromotion: addDays(TODAY, -60) }), ev, TODAY).level).toBe('not-yet');
    const st = readinessOf(student({ lastPromotion: null, startedOn: '2024-01-01' }), ev, TODAY, { from: addDays(TODAY, -179) });
    expect(st).toMatchObject({ sinceLabel: 'started', atLeast: true });
    expect(st.hint).toMatch(/^At least 52 classes since starting/);
    expect(readinessOf(student({ lastPromotion: null, startedOn: null }), ev, TODAY).level).toBe('unknown');
    const s = signalsOf(student({ rank: 'White Belt, 2 Yellow Stripes', lastPromotion: addDays(TODAY, -60) }), [], ev, TODAY);
    expect(promotionNoteFor(s, readinessOf(s.student, ev, TODAY))).toMatch(/^Stripe check: Lani Test \(White Belt, 2 Yellow Stripes\) - 17 classes since the last promotion \(8 wks\)\./);
  });
  it('demo data has at least one of each list item', () => {
    const st = demoRetentionStudents(TODAY);
    const m = mergeWindows([0, 1, 2, 3, 4, 5].map((w) => demoRetentionWindow(TODAY, w)));
    const kinds = new Set<string>();
    let ready = 0;
    for (const s of st.students) {
      const sig = signalsOf(s, st.enrollments, m.events.get(s.id) ?? [], TODAY);
      for (const c of concernsOf(sig, TODAY, { fullFrom: m.fullFrom })) kinds.add(c.kind);
      if (readinessOf(s, m.events.get(s.id) ?? [], TODAY, { from: m.from }).level === 'ready') ready += 1;
    }
    expect([...kinds].sort()).toEqual(['dropping', 'no-class', 'pause-return']);
    expect(ready).toBeGreaterThan(0);
  });
});

describe('§35 on the iPad: check-ins go to the coach review queue only', () => {
  beforeEach(() => {
    messages.value = [];
    ret.resetRetention();
    ret.retentionDone.value = {};
    ret.retentionGuardians.value = {};
    localStorage.clear();
  });
  it('loads students + 6 windows, lists concerns, queues a proposed (unsent) check-in', async () => {
    elevation.value = { token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    const today = demoRetentionStudents(TODAY).today;
    vi.spyOn(api, 'getRetentionStudents').mockResolvedValue(demoRetentionStudents(today));
    const win = vi.spyOn(api, 'getRetentionWindow').mockImplementation(async (w: number) => demoRetentionWindow(today, w));
    vi.spyOn(api, 'getRetentionGuardiansBatch').mockImplementation(async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, { guardians: [{ name: 'Pua Kahale', phone: '+18085550141' }], pronoun: null }])));
    const sms = vi.spyOn(api, 'sendSms');
    const rs = vi.spyOn(api, 'reviewSend');
    await ret.loadRetention(true);
    expect(win).toHaveBeenCalledTimes(6);
    const r = ret.concernRows.value.find((x) => x.signals.student.name === 'Leilani Kahale')!;
    expect(r.concerns[0].kind).toBe('no-class');
    await ret.loadRetentionGuardians(r.signals.student.id);
    expect(ret.queueCheckin(r)).toBe(true);
    expect(messages.value[0]).toMatchObject({ kind: 'retention-checkin', status: 'proposed', guardianPhone: '+18085550141', studentName: 'Leilani Kahale' });
    expect(messages.value[0].text).toMatch(/^Aloha Pua! .*- Mindful Martial Arts team$/);
    expect(sms).not.toHaveBeenCalled();
    expect(rs).not.toHaveBeenCalled();
    expect(ret.openConcernCount.value).toBe(ret.concernRows.value.length - 1);
    expect(ret.beltRows.value.length).toBeGreaterThan(0);
    expect(ret.cardHints.value.get(r.signals.student.id)?.concern?.kind).toBe('no-class');
  });
  it('no phone on file: nothing is queued', async () => {
    elevation.value = { token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    vi.spyOn(api, 'getRetentionStudents').mockResolvedValue(demoRetentionStudents(TODAY));
    vi.spyOn(api, 'getRetentionWindow').mockImplementation(async (w: number) => demoRetentionWindow(TODAY, w));
    vi.spyOn(api, 'getRetentionGuardiansBatch').mockImplementation(async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, { guardians: [], pronoun: null }])));
    await ret.loadRetention(true);
    const r = ret.concernRows.value[0];
    await ret.loadRetentionGuardians(r.signals.student.id);
    expect(ret.queueCheckin(r)).toBe(false);
    expect(messages.value).toHaveLength(0);
  });
  it('v1.14.52 (CALAHR round 4, item 1): 15 cards asking at once make ONE batched guardians request', async () => {
    elevation.value = { token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    const one = vi.spyOn(api, 'getRetentionGuardians');
    const batch = vi.spyOn(api, 'getRetentionGuardiansBatch').mockImplementation(async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, { guardians: [{ name: 'G', phone: '+18085550100' }], pronoun: null }])));
    const ids = Array.from({ length: 15 }, (_, i) => `recStudent${String(i).padStart(7, '0')}`);
    await Promise.all(ids.map((id) => ret.loadRetentionGuardians(id)));
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[0][0]).toHaveLength(15);
    expect(one).not.toHaveBeenCalled();
    expect(ids.every((id) => Array.isArray(ret.retentionGuardians.value[id]))).toBe(true);
  });
});

describe('§34.1 Office writes on the iPad', () => {
  it('the iPad writes only when the server says writes are on, and can undo', async () => {
    elevation.value = { token: 'adm', role: 'admin', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    office.officeActions.value = [];
    const it0 = { id: S1, name: 'Lani Test' } as never;
    const act = vi.spyOn(api, 'officeAction').mockResolvedValue({ ok: true, entry: { id: 'ol_x1', at: '', requestId: 'r', studentId: S1, by: null, before: {}, after: {}, result: 'applied' } });
    const undo = vi.spyOn(api, 'officeUndo').mockResolvedValue({ ok: true, entry: { id: 'ol_x1', at: '', requestId: 'r', studentId: S1, by: null, before: {}, after: {}, result: 'applied', undoneAt: 'x' } });
    office.officeStatus.value = { enabled: true, admin: true, adminPinSet: true, writes: false };
    office.markDone(it0, { action: 'Talked To By Phone', note: 'n', nextBy: null, nextNeeded: null });
    expect(act).not.toHaveBeenCalled();
    office.officeStatus.value = { enabled: true, admin: true, adminPinSet: true, writes: true };
    const a = office.markDone(it0, { action: 'Talked To By Phone', note: 'n', nextBy: '2026-11-25', nextNeeded: 'Call again' });
    await vi.waitFor(() => expect(office.officeActions.value.find((x) => x.id === a.id)?.written).toBe('saved'));
    expect(act.mock.calls[0][1]).toMatchObject({ recordAction: 'Talked To By Phone', note: 'n', actionNeeded: 'Call again', actionNeededBy: '2026-11-25' });
    expect(await office.undoAction(a.id)).toBe(true);
    expect(undo).toHaveBeenCalledWith('ol_x1', 'adm');
    expect(office.officeActions.value.find((x) => x.id === a.id)?.written).toBe('undone');
  });
});
