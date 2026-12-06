/** @vitest-environment happy-dom */
// v1.14: end-of-day review. Made-up names, phones and record ids only (the spec's examples are
// rebuilt as mock data: Noah with two guardians, a make-up booked, a family that wrote about a break). Nothing is sent.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type AbsenceCheckResult, type RosterRow } from '../src/api';
import { elevation } from '../src/state/store';
import {
  applyAbsenceResults,
  closureState,
  messages,
  refreshAbsenceWording,
  reviewOrder,
  setRecipient,
  suggestStatusFromFamily,
  textAnyway,
  type ProposedMessage,
} from '../src/state/messages';
import { absenceText, classPhrase, dayWord } from '../src/domain/absenceTexts';
import { holidayClosures, mergeClosures, nextClassWhen } from '../src/domain/closures';
import { signReviewedText as clientSign } from '../src/domain/reviewSignature';
// @ts-expect-error plain .mjs
import { signReviewedText as serverSign } from '../server/reviewers.mjs';

const WED = '2026-11-18';
const THU = '2026-11-19';
const row = (id: string, first: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date: WED, classId: 'recDemoCdFKdxnEkX', studentId: `recSTU${id.padEnd(11, '0')}`.slice(0, 17), studentName: `${first} Sample`, firstName: first,
  soundsLike: null, prefers: null, photos: [], rank: null, role: 'student', enrollmentId: 'recENR', presents60ThisEnrollment: null,
  presents60AnyClass: null, attendanceDetail: 'Regular', present: false, absent: true, className: 'Wed 4pm Samurai Squad', ...over,
});
const RAY = { name: 'Ray Sample', phone: '(808) 555-0101', primary: false };
const KRYSTLE = { name: 'Krystle Sample', phone: '(808) 555-0102', primary: true };
const res = (rowId: string, over: Partial<AbsenceCheckResult> = {}): AbsenceCheckResult => ({ rowId, guardians: [RAY, KRYSTLE], pronoun: 'he', quo: 'checked', known: null, textedToday: false, primaryOnFile: true, weekdays: [3], makeup: null, family: null, enrollmentStatus: 'Enrolled!', recent: [], ...over });
const apply = (r: AbsenceCheckResult[], rows: RosterRow[], today = WED) => applyAbsenceResults(r, rows.map((x) => ({ row: x, classLabel: x.className! })), today);
const absences = () => messages.value.filter((m) => m.kind === 'absence-checkin');

beforeEach(() => {
  messages.value = [];
  try {
    localStorage.clear();
  } catch {
    /* */
  }
  closureState.value = { status: 'not_configured', closures: mergeClosures([], WED, '2026-12-31') };
  elevation.value = { token: 'coach-token', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
});
afterEach(() => vi.restoreAllMocks());

describe('A2/A3 wording and the day word', () => {
  it('A2 exactly (GDB-25 wording): the class with "the … class", him/her, "I hope to see him back on the mat soon."; the sign-off is the server\'s', () => {
    const t = absenceText('Krystle', [{ rowId: 'r', firstName: 'Noah', classLabel: 'Wed 4pm Samurai Squad', pronoun: 'he' }], { missedDate: WED, today: WED });
    expect(t).toBe('Aloha Krystle, we missed Noah in the Samurai Squad class today! Hope all is well. I hope to see him back on the mat soon.');
    expect(classPhrase('Sat 9am Teen and Adult')).toBe('the Teen and Adult class');
    expect(absenceText('Pat', [{ rowId: 'r', firstName: 'Sam', classLabel: 'x', pronoun: 'they' }])).toContain('I hope to see Sam back on the mat soon.');
    expect(absenceText('Pat', [{ rowId: 'r', firstName: 'Lea', classLabel: 'x', pronoun: 'she' }])).toContain('I hope to see her back');
  });
  it('A3: today / yesterday / on Monday (studio dates); Teal missed Wed, reviewed Thu -> yesterday', () => {
    expect(dayWord(THU, THU)).toBe('today');
    expect(dayWord(WED, THU)).toBe('yesterday');
    expect(dayWord('2026-11-16', THU)).toBe('on Monday');
    expect(absenceText('Pat', [{ rowId: 'r', firstName: 'Teal', classLabel: 'Wed 4pm Samurai Squad', pronoun: null }], { missedDate: WED, today: THU })).toContain(
      'we missed Teal in the Samurai Squad class yesterday!',
    );
  });
  it('a draft made on Wednesday says "yesterday" when the review is opened on Thursday (untouched drafts only)', () => {
    apply([res('rNOAH')], [row('rNOAH', 'Noah')]);
    expect(absences()[0].text).toContain('class today!');
    refreshAbsenceWording(THU);
    expect(absences()[0].text).toContain('class yesterday!');
  });
  it('absence check-ins are signed "Aloha, Mindful Martial Arts Team (message reviewed by Coach <Name> for accuracy)"; other kinds unchanged', () => {
    const milo = { key: 'milo', title: 'Coach', first: 'Milo', label: 'Coach Milo', head: false };
    const body = 'Aloha Krystle, we missed Noah in the Samurai Squad class today! Hope all is well. I hope to see him back on the mat soon.';
    const want = `${body}\nAloha, Coach Milo (drafted with some AI help)`;
    expect(serverSign(body, milo, undefined, 'absence-checkin')).toBe(want);
    expect(clientSign(body, milo, undefined, 'absence-checkin')).toBe(want);
    // re-signed by someone else: only the sender is named
    expect(serverSign(want, { ...milo, key: 'gabe', first: 'Gabe', title: 'Head Coach' }, undefined, 'absence-checkin')).toBe(`${body}\nAloha, Coach Gabe (drafted with some AI help)`);
    expect(serverSign('See you Tuesday!', milo)).toBe('See you Tuesday!\nAloha, Coach Milo (drafted with some AI help)');
  });
});

describe('A4 next week vs studio closures', () => {
  it('holiday list: Thanksgiving 2026 is Thu Nov 26', () => {
    expect(holidayClosures(2026).find((c) => c.title === 'Thanksgiving')?.date).toBe('2026-11-26');
  });
  it('a Thursday-only student reviewed before Thanksgiving week -> "on Thursday, Dec 3" with the reason chip', () => {
    const closures = mergeClosures([], THU, '2026-12-31');
    expect(nextClassWhen({ today: THU, weekdays: [4], closures })).toEqual({ when: 'on Thursday, Dec 3', reason: 'Thursday Nov 26 closed: Thanksgiving' });
    // another class day next week is open -> keep "next week"
    expect(nextClassWhen({ today: THU, weekdays: [1, 4], closures })).toEqual({ when: 'next week', reason: null });
    // closed for weeks (a calendar winter break) -> "after the break"
    const brk = Array.from({ length: 21 }, (_, i) => ({ date: new Date(Date.parse('2026-11-20') + i * 86_400_000).toISOString().slice(0, 10), title: 'Winter break', source: 'calendar' as const }));
    expect(nextClassWhen({ today: THU, weekdays: [4], closures: brk }).when).toBe('after the break');
  });
  it('the draft uses it, and "Couldn\'t check the studio calendar" when the calendar failed (plain wording)', () => {
    apply([res('rTHU', { weekdays: [4] })], [row('rTHU', 'Noah', { date: THU, className: 'Thu 4pm Samurai Squad' })], THU);
    // GDB-25: the text no longer names the next class day ("soon"); the reason chip still tells the coach about the closure.
    expect(absences()[0].text).toContain('I hope to see him back on the mat soon.');
    expect(absences()[0].reasonChip).toBe('Thursday Nov 26 closed: Thanksgiving');
    messages.value = [];
    localStorage.clear();
    closureState.value = { status: 'failed', closures: [] };
    apply([res('rTHU2', { weekdays: [4] })], [row('rTHU2', 'Noah', { date: THU })], THU);
    expect(absences()[0].text).toContain('back on the mat soon.');
    expect(absences()[0].reasonChip).toBe("Couldn't check the studio calendar");
  });
});

describe('A1 one text per student, to the primary guardian', () => {
  it('Noah (Ray + Krystle, Krystle primary): ONE draft to Krystle; picker: Ray, then Both (two separate texts), then back', () => {
    apply([res('rNOAH')], [row('rNOAH', 'Noah')]);
    expect(absences()).toHaveLength(1);
    const m = absences()[0];
    expect(m.guardianName).toBe('Krystle Sample');
    expect(m.text.startsWith('Aloha Krystle,')).toBe(true);
    setRecipient(m.id, 'other');
    expect(absences()[0].guardianName).toBe('Ray Sample');
    expect(absences()[0].text.startsWith('Aloha Ray,')).toBe(true);
    setRecipient(m.id, 'both');
    const both = absences();
    expect(both).toHaveLength(2);
    expect(both.map((x) => x.guardianName).sort()).toEqual(['Krystle Sample', 'Ray Sample']);
    expect(both.map((x) => x.text.split(',')[0]).sort()).toEqual(['Aloha Krystle', 'Aloha Ray']);
    setRecipient(m.id, 'primary');
    expect(absences()).toHaveLength(1);
    expect(absences()[0].guardianName).toBe('Krystle Sample');
  });
  it('no primary on file: the first guardian with a phone, with a note', () => {
    apply([res('rNP', { guardians: [{ name: 'No Phone', phone: null }, { name: 'Ray Sample', phone: '(808) 555-0101' }], primaryOnFile: false })], [row('rNP', 'Noah')]);
    expect(absences()[0].guardianName).toBe('Ray Sample');
    expect(absences()[0].note).toContain('No primary guardian on file');
  });
});

describe('A5/A6 no text when a make-up is booked or the family wrote about a break', () => {
  it('Aria (make-up booked Thu): no draft, a "No text needed" card with the reason; Text anyway makes the draft', () => {
    apply([res('rARIA', { makeup: { date: THU, classLabel: 'Thu 4pm Samurai Squad' } })], [row('rARIA', 'Aria')]);
    expect(absences()).toHaveLength(0);
    const none = messages.value.find((m) => m.kind === 'absence-none')!;
    expect(none.note).toBe('Booked make-up Thu Nov 19 Thu 4pm Samurai Squad');
    textAnyway(none.id);
    expect(absences()).toHaveLength(1);
    expect(absences()[0].text).toContain('we missed Aria in the Samurai Squad class');
  });
  it('Maven (family said she is on a break): no absence text, a Family update card, and "Suggest status: On break" files a suggestion only', async () => {
    const recent = [{ direction: 'incoming' as const, text: 'Maven is taking a break from classes for a while', date: '2026-11-12' }];
    apply([res('rMAVEN', { pronoun: 'she', family: { kind: 'break', snippet: 'Maven is taking a break from classes for a while', date: '2026-11-12' }, enrollmentStatus: 'Enrolled!', recent })], [row('rMAVEN', 'Maven')]);
    expect(absences()).toHaveLength(0);
    const fam = messages.value.find((m) => m.kind === 'family-update')!;
    expect(fam.note).toContain('Family said Maven is on a break (Thu Nov 12)');
    expect(fam.note).toContain('Enrollment status is “Enrolled!”');
    expect(fam.recent).toEqual(recent);
    const spy = vi.spyOn(api, 'suggestEnrollment').mockResolvedValue({ id: 'sug_1', status: 'queued' });
    expect(await suggestStatusFromFamily(fam.id)).toBe(true);
    expect(spy.mock.calls[0][0]).toMatchObject({ proposedDetail: 'On break', source: 'coach-view', label: 'Suggest status: On break' });
    expect(JSON.stringify(spy.mock.calls[0][0])).not.toMatch(/\bfld[A-Za-z0-9]{14}\b/);
    expect(messages.value.find((m) => m.id === fam.id)!.statusSuggested).toBe(true);
  });
});

describe('A7 trials first; purchase links in Office, not in the coach Messages', () => {
  it('review order: trial follow-ups, then absences, then the rest', () => {
    const mk = (kind: ProposedMessage['kind'], at: number) => ({ id: kind + at, kind, createdAt: at }) as ProposedMessage;
    expect(reviewOrder([mk('why-present', 3), mk('absence-checkin', 2), mk('trial-followup', 1), mk('family-update', 4)]).map((m) => m.kind)).toEqual(['absence-checkin', 'family-update', 'trial-followup', 'why-present']); // v1.14.60: absences lead (this week first)
  });
  it('the Messages sheet no longer renders the purchase-links editor; Office > Messages setup does', () => {
    const msgs = readFileSync('src/ui/Messages.tsx', 'utf8');
    const sheet = msgs.slice(msgs.indexOf('export function MessagesSheet'));
    expect(sheet).not.toMatch(/<PurchaseLinks/);
    const office = readFileSync('src/ui/Office.tsx', 'utf8');
    expect(office).toMatch(/\['msgsetup', 'Messages setup', 0\]/);
    expect(office).toMatch(/<PurchaseLinks \/>/);
  });
});
