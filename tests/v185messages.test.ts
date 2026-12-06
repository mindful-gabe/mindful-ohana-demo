/** @vitest-environment happy-dom */
// v1.8.5 self-review: the Messages client logic of v1.8.1-v1.8.5 (sibling texts, two guardians, approve gating,
// Send, absence check-ins). Nothing here talks to a server: api calls are stubbed.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, type RosterRow } from '../src/api';
import { elevation } from '../src/state/store';
import {
  approve,
  dropPresentFromAbsence,
  editText,
  messages,
  proposeFor,
  queueAbsences,
  runAbsenceChecks,
  sendViaApp,
  setTrialOutcome,
} from '../src/state/messages';
import { todayInStudioTz } from '../src/domain/dates';

const T = todayInStudioTz();
const row = (id: string, first: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date: T, classId: 'c1', studentId: `stu-${id}`, studentName: `${first} Lee`, firstName: first,
  soundsLike: null, prefers: null, photos: [], rank: null, role: 'student', enrollmentId: 'recENR', presents60ThisEnrollment: null,
  presents60AnyClass: null, attendanceDetail: 'Trial', present: true, absent: false, className: 'Mon 3:10pm Mini Ninjas', ...over,
});
const MOM = { name: 'Nora Lee', phone: '(808) 555-0142' };
const DAD = { name: 'Sam Lee', phone: '(808) 555-0143' };

beforeEach(() => {
  messages.value = [];
  try { localStorage.clear(); } catch { /* */ }
  elevation.value = { token: 'coach-token', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
});
afterEach(() => vi.restoreAllMocks());

describe('trial texts on the iPad', () => {
  it('siblings the same day share ONE text per guardian; a child with two guardians gets the same outcome on both cards', async () => {
    vi.spyOn(api, 'getGuardians').mockResolvedValue({ guardians: [MOM, DAD], pronoun: 'he' });
    await proposeFor('trial-followup', row('r1', 'Owen'), 'Mon 3:10pm Mini Ninjas', { quiet: true, classCode: 'ID_01' });
    await proposeFor('trial-followup', row('r2', 'Clara'), 'Mon 4pm Samurai Squad', { quiet: true, classCode: 'ID_02' });
    expect(messages.value).toHaveLength(2); // one per guardian
    expect(messages.value.every((m) => m.kids?.length === 2)).toBe(true);
    setTrialOutcome(messages.value[0].id, 'r1', 'well');
    expect(messages.value.every((m) => m.kids!.find((k) => k.rowId === 'r1')!.outcome === 'well')).toBe(true);
  });

  it('approve needs every outcome and no link placeholder; editing an approved text sends it back for approval', async () => {
    vi.spyOn(api, 'getGuardians').mockResolvedValue({ guardians: [MOM], pronoun: 'she' });
    await proposeFor('trial-followup', row('r3', 'Mia'), 'Mon 3:10pm Mini Ninjas', { quiet: true, classCode: 'ID_77' });
    const id = messages.value[0].id;
    approve(id);
    expect(messages.value[0].status).toBe('proposed'); // no outcome yet
    setTrialOutcome(id, 'r3', 'well');
    approve(id);
    expect(messages.value[0].status).toBe('proposed'); // "[ID_77 link]" placeholder
    editText(id, messages.value[0].text.replace('[ID_77 link]', 'https://example.test/x'));
    approve(id);
    expect(messages.value[0].status).toBe('approved');
    editText(id, `${messages.value[0].text} Thanks!`);
    expect(messages.value[0].status).toBe('proposed');
  });
});

describe('Send (studio Quo line)', () => {
  const approved = () => {
    messages.value = [{ id: 'a1', kind: 'why-absent', rowId: 'r9', studentName: 'Mia', classLabel: 'x', date: T, guardianName: 'Nora', guardianPhone: MOM.phone, text: 'Aloha', prevText: null, status: 'approved', createdAt: Date.now(), note: '' }];
  };
  it('a send marks it sent with Quo status; a retry reuses the same request id', async () => {
    approved();
    const spy = vi.spyOn(api, 'sendSms').mockRejectedValueOnce(new ApiError(503, 'maybe_sent', 'may have been sent')).mockResolvedValueOnce({ id: 'AC1', status: 'queued', sentAt: 't' });
    expect(await sendViaApp('a1')).toBe(false);
    expect(messages.value[0].status).toBe('approved');
    expect(await sendViaApp('a1')).toBe(true);
    expect(spy.mock.calls[0][0].requestId).toBe(spy.mock.calls[1][0].requestId);
    expect(messages.value[0]).toMatchObject({ status: 'sent', sentVia: 'app', quoId: 'AC1', quoStatus: 'queued' });
  });
  it('a duplicate warning sends nothing unless the coach confirms', async () => {
    approved();
    const spy = vi.spyOn(api, 'sendSms').mockRejectedValue(new ApiError(409, 'duplicate', 'Send it again anyway?'));
    vi.stubGlobal('confirm', () => false);
    expect(await sendViaApp('a1')).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(messages.value[0].status).toBe('approved');
    vi.unstubAllGlobals();
  });
  it('only approved texts can be sent', async () => {
    approved();
    messages.value = [{ ...messages.value[0], status: 'proposed' }];
    const spy = vi.spyOn(api, 'sendSms');
    expect(await sendViaApp('a1')).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('absence check-ins on the iPad', () => {
  const absent = (id: string, first: string) => row(id, first, { present: false, attendanceDetail: 'Regular' });
  it('siblings -> one text per guardian; absence known -> a known card; texted today -> nothing; each row once a day', async () => {
    vi.spyOn(api, 'checkAbsences').mockImplementation(async (ids: string[]) =>
      ids.map((id) => ({ rowId: id, guardians: id === 'k3' ? [DAD] : [MOM], pronoun: null, quo: 'no_key' as const, known: id === 'k3' ? { snippet: 'He is sick today', source: 'quo' as const } : null, textedToday: id === 'k4' })),
    );
    queueAbsences([absent('k1', 'Mia'), absent('k2', 'Leo'), absent('k3', 'Kai'), absent('k4', 'Noa')], 'Mon 3:10pm Mini Ninjas');
    await runAbsenceChecks();
    const checkins = messages.value.filter((m) => m.kind === 'absence-checkin');
    expect(checkins).toHaveLength(1);
    expect(checkins[0].text).toContain('we missed Mia and Leo in the Mini Ninjas class today'); // v1.14 (A2) wording
    expect(checkins[0].note).toContain('Correspondence not checked (no Quo key)');
    expect(messages.value.filter((m) => m.kind === 'absence-known')[0].note).toContain('He is sick today');
    expect(messages.value.some((m) => m.absKids?.some((k) => k.rowId === 'k4'))).toBe(false);
    // re-completing the class queues nothing new for rows already handled today
    queueAbsences([absent('k1', 'Mia')], 'Mon 3:10pm Mini Ninjas');
    expect(await runAbsenceChecks()).toBe(0);
  });
  it('a child marked Present after an unlock drops off the proposed text', async () => {
    vi.spyOn(api, 'checkAbsences').mockImplementation(async (ids: string[]) => ids.map((id) => ({ rowId: id, guardians: [MOM], pronoun: null, quo: 'no_key' as const, known: null, textedToday: false })));
    queueAbsences([absent('p1', 'Mia'), absent('p2', 'Leo')], 'Mon 3:10pm Mini Ninjas');
    await runAbsenceChecks();
    dropPresentFromAbsence(['p2']);
    const m = messages.value.find((x) => x.kind === 'absence-checkin')!;
    expect(m.absKids!.map((k) => k.rowId)).toEqual(['p1']);
    expect(m.text).toContain('we missed Mia in the Mini Ninjas class today'); // v1.14 (A2) wording
  });
});
