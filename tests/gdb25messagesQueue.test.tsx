/** @vitest-environment happy-dom */
// GDB-25 (Gabe, 30 Nov 2026): Messages review screen in Coach Mode. Bulk "Skip everything not from today" (HST), the ONE
// Lost & Found card (multi-class 3/4/5 PM + day, guardians deduped, one Send through the per-item approve + send path),
// the Lost & Found and missed-student wording, and the editable missed-student default message. Made-up people and 555
// numbers only; the API is mocked; nothing is sent anywhere real.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type ClassTab, type GuardianContact, type RosterRow } from '../src/api';
import { messages, messagesOpen, notFromToday, queueProposal, skipBatches, skipNotFromToday, undoSkipBatch, type ProposedMessage } from '../src/state/messages';
import { reviewersInfo, reviewerSession } from '../src/state/review';
import { officeStatus } from '../src/state/office';
import { classes as storeClasses, elevation, selectedDate, serverRows, toast } from '../src/state/store';
import * as lf from '../src/state/lostFound';
import { absenceText, absenceTemplateNow, labelledTemplate, setAbsenceTemplateOverride } from '../src/domain/absenceTexts';
import { ABSENCE_TEMPLATE_KEY, absenceTemplateSaved, previewAbsence, saveAbsenceTemplate, templateEditorOpen, templateProblems } from '../src/state/messageTemplate';
import { todayInStudioTz } from '../src/domain/dates';
import { AbsenceTemplateEditor, BulkSkipBar, LeftBehindReviewCard, MessagesSheet } from '../src/ui/Messages';
import { endCoachSession, startCoachSession } from '../src/state/rosterMode';

import { dayWord } from '../src/domain/absenceTexts';
const dayWordFor = (d: string) => dayWord(d, '2026-11-30');
const PICKUP = 'The item is available for pickup in the storage shed outside the studio entrance.';
const flush = async (n = 8) => {
  for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const msg = (over: Partial<ProposedMessage>): ProposedMessage => ({ id: over.id ?? crypto.randomUUID(), kind: 'absence-checkin', rowId: '', studentName: 'Kai Test', classLabel: 'Mon 3:10pm Mini Ninjas', date: '2026-11-30', guardianName: 'Leah Test', guardianPhone: '(808) 555-0181', text: 'Aloha Leah', prevText: null, status: 'proposed', createdAt: Date.now(), note: '', ...over });
const row = (id: string, studentId: string, name: string, classId: string, present: boolean, date: string, role = 'student') => ({ id, studentId, studentName: name, firstName: name.split(' ')[0], present, role, date, classId, className: '' }) as unknown as RosterRow;
const cls = (id: string, label: string) => ({ id, label }) as ClassTab;
let host: HTMLElement;

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  messages.value = [];
  skipBatches.value = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  officeStatus.value = { enabled: true, lostFound: true } as never;
  elevation.value = { token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
  lf.lfRecipients.value = null;
  lf.lfSlots.value = [...lf.LF_ALL_SLOTS];
  reviewersInfo.value = null;
  reviewerSession.value = null;
});
afterEach(() => {
  render(null, host);
  host.remove();
  messagesOpen.value = false;
  templateEditorOpen.value = false;
  officeStatus.value = null;
  saveAbsenceTemplate(null);
  endCoachSession('exit');
});

describe('1. Skip everything not from today (HST)', () => {
  it('HST boundary: 11:59 PM HST Nov 30 is still Nov 30; 12:00 AM HST Dec 1 makes Nov 30 "not from today"', () => {
    expect(todayInStudioTz(new Date('2026-12-01T09:59:00Z'))).toBe('2026-11-30'); // 11:59 PM HST
    expect(todayInStudioTz(new Date('2026-12-01T10:00:00Z'))).toBe('2026-12-01'); // midnight HST
    const list = [msg({ id: 'a', date: '2026-11-30' }), msg({ id: 'b', date: '2026-11-29' })];
    expect(notFromToday(list, todayInStudioTz(new Date('2026-12-01T09:59:00Z'))).map((m) => m.id)).toEqual(['b']);
    expect(notFromToday(list, todayInStudioTz(new Date('2026-12-01T10:00:00Z'))).map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('only waiting texts from before today are skipped (never deleted); today, sent and already-skipped ones are untouched; Undo restores', () => {
    messages.value = [
      msg({ id: 'old-proposed', date: '2026-11-28' }),
      msg({ id: 'old-approved', date: '2026-11-29', status: 'approved', approvedBy: 'milo', approvedByLabel: 'Coach Milo' }),
      msg({ id: 'old-sent', date: '2026-11-27', status: 'sent' }),
      msg({ id: 'old-skipped', date: '2026-11-27', status: 'skipped' }),
      msg({ id: 'today', date: '2026-11-30' }),
      msg({ id: 'no-date', date: '' }),
    ];
    const batch = skipNotFromToday('2026-11-30', '2026-11-30T20:00:00.000Z')!;
    expect(batch.items.map((i) => [i.id, i.prev])).toEqual([['old-proposed', 'proposed'], ['old-approved', 'approved']]);
    const by = Object.fromEntries(messages.value.map((m) => [m.id, m.status]));
    expect(by).toEqual({ 'old-proposed': 'skipped', 'old-approved': 'skipped', 'old-sent': 'sent', 'old-skipped': 'skipped', today: 'proposed', 'no-date': 'proposed' });
    expect(messages.value).toHaveLength(6); // nothing deleted
    expect(messages.value.find((m) => m.id === 'old-approved')!.bulkSkip).toEqual({ batch: batch.id, at: '2026-11-30T20:00:00.000Z', prev: 'approved' });
    expect(JSON.parse(localStorage.getItem('mima.gdb25.skipBatches')!)[0].items).toHaveLength(2); // audit log on this iPad
    expect(skipNotFromToday('2026-11-30')).toBeNull(); // nothing left to skip
    expect(undoSkipBatch(batch.id)).toBe(2);
    const after = Object.fromEntries(messages.value.map((m) => [m.id, m.status]));
    expect(after['old-proposed']).toBe('proposed');
    expect(after['old-approved']).toBe('approved');
    expect(after['old-skipped']).toBe('skipped'); // skipped by hand before: stays skipped
    expect(messages.value.find((m) => m.id === 'old-approved')!.approvedBy).toBe('milo');
  });

  it('the button asks first (Cancel changes nothing), then skips and offers Undo', async () => {
    const today = todayInStudioTz();
    messages.value = [msg({ id: 'old', date: '2020-01-02' }), msg({ id: 'now', date: today })];
    render(h(BulkSkipBar, {}), host);
    const btn = () => [...host.querySelectorAll('button')].find((b) => /Skip everything not from today/.test(b.textContent ?? '')) as HTMLButtonElement;
    expect(btn().textContent).toContain('(1)');
    await act(async () => btn().click());
    const dialog = host.querySelector('[data-testid="bulk-skip-confirm"]')!;
    expect(dialog.textContent).toMatch(/Skip the 1 waiting text from before today .*Hawaii time.*not deleted/);
    await act(async () => ([...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Cancel') as HTMLButtonElement).click());
    expect(messages.value.every((m) => m.status === 'proposed')).toBe(true);
    await act(async () => btn().click());
    await act(async () => ([...host.querySelectorAll('[data-testid="bulk-skip-confirm"] button')].find((b) => /Yes, skip 1/.test(b.textContent ?? '')) as HTMLButtonElement).click());
    expect(messages.value.map((m) => m.status)).toEqual(['skipped', 'proposed']);
    expect(host.querySelector('[data-testid="bulk-skip-undo"]')!.textContent).toMatch(/Skipped 1 text from before today/);
    await act(async () => ([...host.querySelectorAll('[data-testid="bulk-skip-undo"] button')][0] as HTMLButtonElement).click());
    expect(messages.value.map((m) => m.status)).toEqual(['proposed', 'proposed']);
  });
});

describe('2. Lost & Found: one card, classes x day, guardians deduped', () => {
  const D = '2026-11-30';
  const classes = [cls('c3', 'Mon 3:10pm Mini Ninjas'), cls('c4', 'Mon 4pm Samurai Squad'), cls('c5', 'Mon 5:05pm Mini Ninjas'), cls('c10', 'Sat 10am Samurai Squad')];
  const rows = [
    row('r1', 's1', 'Kai Test', 'c3', true, D),
    row('r2', 's2', 'Lani Test', 'c4', true, D), // Kai's sister: same guardian
    row('r3', 's1', 'Kai Test', 'c5', true, D), // Kai again at 5 PM: one student
    row('r4', 's4', 'Noa Absent', 'c3', false, D),
    row('r5', 's5', 'Ana Lee', 'c5', true, D),
    row('r6', 's6', 'Coach Milo', 'c4', true, D, 'staff'),
    row('r7', 's7', 'Sat Kid', 'c10', true, D),
  ];
  const guardians: Record<string, GuardianContact[]> = {
    r1: [{ name: 'Leah Test', phone: '(808) 555-0181' }, { name: 'Tom Test', phone: null }],
    r2: [{ name: 'Leah Test', phone: '+1 808-555-0181' }],
    r3: [{ name: 'Leah Test', phone: '(808) 555-0181' }],
    r5: [{ name: 'Joy Lee', phone: '808-555-0189' }],
    r7: [{ name: 'Sat Parent', phone: '808-555-0177' }],
  };
  beforeEach(() => {
    selectedDate.value = '2026-11-01'; // another day on screen: the card reads that day's roster from the server
    lf.lfDate.value = D;
    vi.spyOn(api, 'getRoster').mockResolvedValue({ gymId: 'mima', date: D, classes, rows });
    vi.spyOn(api, 'getGuardians').mockImplementation(async (id: string) => ({ guardians: guardians[id] ?? [], pronoun: null }));
  });

  it('class mapping by start hour: 3:10 -> 3 PM, 4pm -> 4 PM, 5:05 / 5pm -> 5 PM, other hours -> none', () => {
    expect(lf.slotOfClass('Mon 3:10pm Mini Ninjas')).toBe('3pm');
    expect(lf.slotOfClass('Tue 4pm Samurai Squad')).toBe('4pm');
    expect(lf.slotOfClass('Mon 5:05pm Mini Ninjas')).toBe('5pm');
    expect(lf.slotOfClass('Wed 5pm Teen and Adult Class')).toBe('5pm');
    expect(lf.slotOfClass('Sat 10am Samurai Squad')).toBeNull();
    expect(lf.slotOfClass('#01_Mon_3pm')).toBe('3pm');
    expect(lf.slotOfClass('4:00 Samurai Squad')).toBe('4pm'); // the mock / Airtable time label with no am/pm
    expect(lf.slotOfClass('3:10 Mini Ninjas')).toBe('3pm');
    expect(lf.slotOfClass('')).toBeNull();
  });

  it('defaults: all three classes picked, day = today (HST)', () => {
    expect(lf.LF_ALL_SLOTS).toEqual(['3pm', '4pm', '5pm']);
    lf.lfSlots.value = [...lf.LF_ALL_SLOTS];
    expect(lf.lfSlots.value).toEqual(['3pm', '4pm', '5pm']);
    expect(lf.lfDate.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('recipients: Present students of ANY picked class that day; one text per guardian phone across siblings and classes', async () => {
    await lf.loadLfRecipients(D, ['3pm', '4pm', '5pm']);
    const r = lf.lfRecipients.value!;
    expect(r.list.map((x) => [x.name, x.firstName, x.students])).toEqual([['Leah Test', 'Leah', ['Kai Test', 'Lani Test']], ['Joy Lee', 'Joy', ['Ana Lee']]]);
    expect(r.students).toBe(3); // Kai once, Lani, Ana (no absent, no staff, no Saturday class)
    expect(vi.mocked(api.getRoster)).toHaveBeenCalledWith(D);
    lf.lfSlots.value = ['4pm']; // (an answer for picks no longer on screen is dropped, so the picks match)
    await lf.loadLfRecipients(D, ['4pm']);
    expect(lf.lfRecipients.value!.list.map((x) => x.name)).toEqual(['Leah Test']);
    lf.lfSlots.value = ['5pm']; // (an answer for picks no longer on screen is dropped, so the picks match)
    await lf.loadLfRecipients(D, ['5pm']);
    expect(lf.lfRecipients.value!.list.map((x) => [x.name, x.students])).toEqual([['Leah Test', ['Kai Test']], ['Joy Lee', ['Ana Lee']]]);
    lf.lfSlots.value = []; // (an answer for picks no longer on screen is dropped, so the picks match)
    await lf.loadLfRecipients(D, []);
    expect(lf.lfRecipients.value!.list).toEqual([]);
    expect(lf.studentsInSlots(rows, new Map(classes.map((c) => [c.id, c.label])), '2026-11-29', ['3pm', '4pm', '5pm'])).toEqual([]); // another day: nobody
  });

  it('the day on screen: uses the roster already loaded (with its class names, so 3/4/5 PM match), not a server read', async () => {
    selectedDate.value = D;
    storeClasses.value = classes;
    serverRows.value = rows;
    try {
      await lf.loadLfRecipients(D, ['3pm', '4pm', '5pm']);
      expect(vi.mocked(api.getRoster)).not.toHaveBeenCalled();
      expect(lf.lfRecipients.value!.list.map((x) => x.name)).toEqual(['Leah Test', 'Joy Lee']);
      expect(lf.lfRecipients.value!.students).toBe(3);
    } finally {
      storeClasses.value = [];
      serverRows.value = [];
    }
  });

  it('the card: one card, count + preview with the first guardian; toggling a class changes who gets it', async () => {
    lf.lfSlots.value = [...lf.LF_ALL_SLOTS];
    render(h(LeftBehindReviewCard, {}), host);
    await flush();
    expect(host.querySelectorAll('[data-testid="review-left-behind"]')).toHaveLength(1);
    expect([...host.querySelectorAll('[role="checkbox"]')].map((b) => [b.textContent, b.getAttribute('aria-checked')])).toEqual([['✓ 3 PM', 'true'], ['✓ 4 PM', 'true'], ['✓ 5 PM', 'true']]);
    expect(host.querySelector('[data-testid="lf-count"]')!.textContent).toContain('2 guardians (3 students who came)');
    const preview = host.querySelector('[data-testid="lf-preview"]')!.textContent!;
    expect(preview).toContain('to Leah');
    expect(preview).toContain('Aloha Leah, something was left at the studio');
    expect(preview).toContain(PICKUP);
    await act(async () => ([...host.querySelectorAll('[role="checkbox"]')][0] as HTMLButtonElement).click()); // 3 PM off
    await act(async () => ([...host.querySelectorAll('[role="checkbox"]')][1] as HTMLButtonElement).click()); // 4 PM off
    await flush();
    expect(lf.lfSlots.value).toEqual(['5pm']);
    expect(host.querySelector('[data-testid="lf-count"]')!.textContent).toContain('2 guardians (2 students who came)');
  });

  it('one Send = a personal copy per guardian, each approved and sent with the per-item reviewSend (no other send path)', async () => {
    reviewersInfo.value = { reviewers: [], smsEnabled: true, testOnly: true } as never;
    reviewerSession.value = { token: 'rev-tok', expiresAt: Date.now() + 600_000, reviewer: { key: 'milo', title: 'Coach', first: 'Milo', label: 'Coach Milo', head: false } } as never;
    const review = vi.spyOn(api, 'reviewSend').mockImplementation(async (b) => ({ id: 'q1', status: 'queued', sentAt: '2026-11-30T21:00:00Z', reviewer: 'Coach Milo', finalText: b.text }) as never);
    const sms = vi.spyOn(api, 'sendSms');
    await lf.loadLfRecipients(D, ['3pm', '4pm', '5pm']);
    const out = await lf.sendLostFound('https://x.test', D);
    expect(out).toEqual({ queued: 2, sent: 2, held: 0, failed: 0 });
    expect(sms).not.toHaveBeenCalled();
    expect(review.mock.calls.map(([b, tok]) => [b.to, b.kind, tok])).toEqual([['+18085550181', 'lost-found', 'rev-tok'], ['+18085550189', 'lost-found', 'rev-tok']]);
    expect(review.mock.calls[0][0].text).toBe(`Aloha Leah, something was left at the studio today. Is it yours? See photos: https://x.test/lost. ${PICKUP} Mahalo! - Mindful Martial Arts Team`);
    expect(review.mock.calls[1][0].text).toMatch(/^Aloha Joy, /);
    expect(messages.value.filter((m) => m.kind === 'lost-found').map((m) => [m.status, m.approvedBy])).toEqual([['sent', 'milo'], ['sent', 'milo']]);
    // a second Send that day never texts the same numbers again
    expect(await lf.sendLostFound('https://x.test', D)).toEqual({ queued: 0, sent: 0, held: 2, failed: 0 });
    expect(review).toHaveBeenCalledTimes(2);
  });

  it('texting off (or no reviewer yet): nothing is sent; the copies wait inside the card, not as one card each in the list', async () => {
    reviewersInfo.value = { reviewers: [], smsEnabled: false, testOnly: true } as never;
    const review = vi.spyOn(api, 'reviewSend');
    const sms = vi.spyOn(api, 'sendSms');
    await lf.loadLfRecipients(D, ['3pm', '4pm', '5pm']);
    expect(await lf.sendLostFound('https://x.test', D)).toEqual({ queued: 2, sent: 0, held: 0, failed: 0 });
    expect(review).not.toHaveBeenCalled();
    expect(sms).not.toHaveBeenCalled();
    expect(messages.value.filter((m) => m.kind === 'lost-found').every((m) => m.status === 'proposed')).toBe(true);
    startCoachSession();
    messagesOpen.value = true;
    render(h(MessagesSheet, {}), host);
    await flush();
    expect(host.querySelectorAll('.msg-texts > .msg-card')).toHaveLength(0); // no card per guardian in the list
    expect(host.querySelector('.msg-lf__waiting summary')!.textContent).toBe('2 Lost & Found texts not sent yet for this day');
  });

  // ---- GDB-25 review fix 1 (MUST): never send a stale list ----
  const signIn = () => {
    reviewersInfo.value = { reviewers: [], smsEnabled: true, testOnly: true } as never;
    reviewerSession.value = { token: 'rev-tok', expiresAt: Date.now() + 600_000, reviewer: { key: 'milo', title: 'Coach', first: 'Milo', label: 'Coach Milo', head: false } } as never;
    return vi.spyOn(api, 'reviewSend').mockImplementation(async (b) => ({ id: 'q1', status: 'queued', sentAt: '2026-11-30T21:00:00Z', reviewer: 'Coach Milo', finalText: b.text }) as never);
  };
  const deferGuardians = () => {
    const gate: { open: () => void } = { open: () => {} };
    const wait = new Promise<void>((res) => (gate.open = res));
    vi.mocked(api.getGuardians).mockImplementation(async (id: string) => (await wait, { guardians: guardians[id] ?? [], pronoun: null }));
    return gate;
  };

  it('refuses a list made for other classes (a class unticked after the list loaded): nothing queued or sent', async () => {
    const review = signIn();
    lf.lfSlots.value = ['3pm', '4pm', '5pm'];
    await lf.loadLfRecipients(D, ['3pm', '4pm', '5pm']);
    lf.lfSlots.value = ['5pm']; // changed; the new list is not loaded yet
    const out = await lf.sendLostFound('https://x.test', D);
    expect(out).toMatchObject({ queued: 0, sent: 0, refused: 'stale' });
    expect(review).not.toHaveBeenCalled();
    expect(messages.value).toHaveLength(0);
    expect(toast.value?.text).toMatch(/still updating.*Nothing was sent/);
  });

  it('refuses a list for another day (the day changed after the list loaded)', async () => {
    const review = signIn();
    await lf.loadLfRecipients(D, ['3pm', '4pm', '5pm']);
    lf.lfDate.value = '2026-11-29';
    expect(await lf.sendLostFound('https://x.test', D)).toMatchObject({ queued: 0, refused: 'stale' });
    expect(review).not.toHaveBeenCalled();
  });

  it('refuses while the list is loading, even when the key matches; sends once loading is done (the matching case)', async () => {
    const review = signIn();
    await lf.loadLfRecipients(D, ['3pm', '4pm', '5pm']);
    const gate = deferGuardians();
    const reload = lf.loadLfRecipients(D, ['3pm', '4pm', '5pm']); // same classes + day, still loading
    await flush(2);
    expect(lf.lfLoading.value).toBe(true);
    expect(await lf.sendLostFound('https://x.test', D)).toMatchObject({ queued: 0, refused: 'loading' });
    expect(review).not.toHaveBeenCalled();
    gate.open();
    await reload;
    expect(lf.lfLoading.value).toBe(false);
    expect(await lf.sendLostFound('https://x.test', D)).toEqual({ queued: 2, sent: 2, held: 0, failed: 0 });
    expect(review).toHaveBeenCalledTimes(2);
  });

  it('two overlapping loads: still "loading" until the last one finishes', async () => {
    const gate = deferGuardians();
    const a = lf.loadLfRecipients(D, ['3pm', '4pm', '5pm']);
    const b2 = lf.loadLfRecipients(D, ['3pm', '4pm', '5pm']);
    await flush(2);
    expect(lf.lfLoading.value).toBe(true);
    gate.open();
    await Promise.all([a, b2]);
    expect(lf.lfLoading.value).toBe(false);
  });

  it('the card: the confirm closes when a class or the day changes, and "Yes" is off while the list reloads', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-30T20:00:00Z')); // 10 AM HST
      elevation.value = { ...elevation.value!, expiresAt: Date.now() + 600_000 };
      const review = signIn();
      render(h(LeftBehindReviewCard, {}), host);
      await flush();
      const sendBtn = () => [...host.querySelectorAll('[data-testid="review-left-behind"] button')].find((b) => /^Send to \d/.test(b.textContent ?? '')) as HTMLButtonElement;
      const yes = () => host.querySelector('[role="alertdialog"] .msg-btn--primary') as HTMLButtonElement | null;
      // open the confirm, then untick 3 PM: the confirm is gone
      await act(async () => sendBtn().click());
      await flush();
      expect(yes()).toBeTruthy();
      await act(async () => ([...host.querySelectorAll('[role="checkbox"]')][0] as HTMLButtonElement).click());
      expect(host.querySelector('[role="alertdialog"]')).toBeNull();
      await flush();
      // open it again, then change the day: gone again
      await act(async () => sendBtn().click());
      await flush();
      const day = host.querySelector('input[type="date"]') as HTMLInputElement;
      await act(async () => { day.value = '2026-11-29'; day.dispatchEvent(new Event('input', { bubbles: true })); });
      expect(host.querySelector('[role="alertdialog"]')).toBeNull();
      await act(async () => { day.value = D; day.dispatchEvent(new Event('input', { bubbles: true })); });
      await flush();
      // a slow reload while the confirm is open: Yes is off and tapping it sends nothing
      const gate = deferGuardians();
      await act(async () => sendBtn().click()); // opening the confirm reloads the list (fresh attendance)
      await flush(2);
      expect(yes()!.disabled).toBe(true);
      expect(yes()!.textContent).toBe('Updating the list…');
      await act(async () => yes()!.click());
      expect(review).not.toHaveBeenCalled();
      gate.open();
      await flush();
      expect(yes()!.disabled).toBe(false);
      await act(async () => yes()!.click());
      await flush();
      expect(review).toHaveBeenCalledTimes(2); // the 4 + 5 PM families: Leah (Lani at 4, Kai at 5) and Joy (Ana at 5)
      expect(review.mock.calls.map(([b]) => b.to)).toEqual(['+18085550181', '+18085550189']);
    } finally {
      vi.useRealTimers();
    }
  });

  // ---- review fix 2: the toast wording ----
  it('the toast says "already queued or texted", not "already texted", for copies waiting from before', async () => {
    reviewersInfo.value = { reviewers: [], smsEnabled: false, testOnly: true } as never;
    await lf.loadLfRecipients(D, ['3pm', '4pm', '5pm']);
    await lf.sendLostFound('https://x.test', D); // texting off: 2 copies wait, unsent
    signIn();
    const out = await lf.sendLostFound('https://x.test', D);
    expect(out).toEqual({ queued: 0, sent: 0, held: 2, failed: 0 });
    expect(toast.value?.text).toBe('0 Lost & Found texts sent, 2 skipped (already queued or texted for this day).');
    expect(toast.value?.text).not.toMatch(/already texted/);
  });

  // ---- review fix 3: the day picker covers the last 7 days only (today and 6 back) ----
  it('day picker: today back to 6 days ago; 7+ days back or a future day is refused, and Send refuses an out-of-range day', async () => {
    expect(lf.lfMinDate('2026-11-30')).toBe('2026-11-24');
    expect(lf.setLfDate('2026-11-24', '2026-11-30')).toBe(true);
    expect(lf.setLfDate('2026-11-23', '2026-11-30')).toBe(false); // 7 days back: would read "on Monday", same as today
    expect(lf.lfDate.value).toBe('2026-11-24');
    expect(lf.setLfDate('2026-12-01', '2026-11-30')).toBe(false);
    expect(lf.setLfDate('nope', '2026-11-30')).toBe(false);
    expect(dayWordFor('2026-11-24')).toBe('on Tuesday');
    render(h(LeftBehindReviewCard, {}), host);
    const input = host.querySelector('input[type="date"]') as HTMLInputElement;
    const today = todayInStudioTz();
    expect(input.min).toBe(lf.lfMinDate(today));
    expect(input.max).toBe(today);
    // a typed old day is put back
    lf.lfDate.value = today;
    await act(async () => { input.value = '2020-01-01'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(lf.lfDate.value).toBe(today);
    expect(input.value).toBe(today);
    // Send refuses a day outside the window even if the signal was set some other way
    render(null, host);
    await flush();
    signIn();
    lf.lfDate.value = '2026-11-20';
    lf.lfSlots.value = ['3pm', '4pm', '5pm'];
    lf.lfRecipients.value = { key: lf.lfKey('2026-11-20', ['3pm', '4pm', '5pm']), list: [{ phone: '808-555-0181', name: 'Leah Test', firstName: 'Leah', students: ['Kai Test'] }], noPhone: 0, students: 1 };
    expect(await lf.sendLostFound('https://x.test', '2026-11-30')).toMatchObject({ queued: 0, refused: 'date' });
    expect(messages.value).toHaveLength(0);
  });

  // ---- review fix 4: copies from other days are shown in the card ----
  it('Lost & Found copies waiting from other days are listed in the card (open when one is approved), so Send all never sends a hidden text', async () => {
    lf.lfDate.value = D;
    messages.value = [
      msg({ id: 'lf-old-a', kind: 'lost-found', date: '2026-11-27', status: 'approved', approvedBy: 'milo', guardianName: 'Old Parent', text: 'Aloha Old, something was left…' }),
      msg({ id: 'lf-old-p', kind: 'lost-found', date: '2026-11-26', status: 'proposed', guardianName: 'Older Parent', text: 'Aloha Older…' }),
      msg({ id: 'lf-old-s', kind: 'lost-found', date: '2026-11-26', status: 'sent' }),
      msg({ id: 'lf-today', kind: 'lost-found', date: D, status: 'proposed' }),
    ];
    render(h(LeftBehindReviewCard, { renderCard: (m: ProposedMessage) => h('div', { class: 'stub-card', 'data-id': m.id }, m.guardianName) }), host);
    await flush();
    const other = host.querySelector('[data-testid="lf-other-days"]') as HTMLDetailsElement;
    expect(other.querySelector('summary')!.textContent).toBe('2 Lost & Found texts waiting from other days');
    expect(other.open).toBe(true); // holds an approved copy
    expect([...other.querySelectorAll('.stub-card')].map((e) => e.getAttribute('data-id'))).toEqual(['lf-old-a', 'lf-old-p']);
    expect(host.querySelector('.msg-lf__waiting summary')!.textContent).toBe('1 Lost & Found text not sent yet for this day');
  });

  it('a reviewer is needed before a real Send: sign-in opens, nothing is queued or sent', async () => {
    reviewersInfo.value = { reviewers: [], smsEnabled: true, testOnly: true } as never;
    const review = vi.spyOn(api, 'reviewSend');
    lf.lfSlots.value = ['3pm'];
    await lf.loadLfRecipients(D, ['3pm']);
    expect(await lf.sendLostFound('https://x.test', D)).toEqual({ queued: 0, sent: 0, held: 0, failed: 0 });
    expect(review).not.toHaveBeenCalled();
    expect(messages.value).toHaveLength(0);
  });
});

describe('3. Lost & Found wording', () => {
  it('starts "Aloha <guardian first name>," and always has the pickup note, the /lost link and the sign-off', () => {
    const t = lf.lostFoundText('https://x.test/', { guardianFirst: 'Leah', dayword: 'yesterday' });
    expect(t).toBe(`Aloha Leah, something was left at the studio yesterday. Is it yours? See photos: https://x.test/lost. ${PICKUP} Mahalo! - Mindful Martial Arts Team`);
    expect(t.split(PICKUP)).toHaveLength(2); // exactly once
    expect(lf.lostFoundText('https://x.test')).toMatch(/^Aloha there, /);
  });
  it('the pickup note is put back even if the studio wording leaves it out', async () => {
    const { studio } = await import('../src/config/studio');
    const saved = studio.voice.lostFound.text;
    (studio.voice.lostFound as { text: string }).text = 'Aloha {guardian}, see photos: {url}. Mahalo! - Mindful Martial Arts Team';
    try {
      expect(lf.lostFoundText('https://x.test', { guardianFirst: 'Joy' })).toBe(`Aloha Joy, see photos: https://x.test/lost. ${PICKUP} Mahalo! - Mindful Martial Arts Team`);
    } finally {
      (studio.voice.lostFound as { text: string }).text = saved;
    }
  });
});

describe('4. Missed-student wording + the editable default message', () => {
  const kid = (pronoun: 'he' | 'she' | null, firstName = 'Kai') => ({ rowId: 'r', firstName, classLabel: 'Mon 3:10pm Mini Ninjas', pronoun });
  it('built-in text: "I hope to see him back on the mat soon." with the pronoun rule (him / her / first name / them)', () => {
    expect(absenceText('Leah', [kid('he')])).toBe('Aloha Leah, we missed Kai in the Mini Ninjas class today! Hope all is well. I hope to see him back on the mat soon.');
    expect(absenceText('Leah', [kid('she', 'Lani')])).toContain('I hope to see her back on the mat soon.');
    expect(absenceText('Leah', [kid(null, 'Noa')])).toContain('I hope to see Noa back on the mat soon.');
    expect(absenceText('Leah', [kid('he'), kid('she', 'Lani')])).toContain('I hope to see them back on the mat soon.');
    expect(absenceText('Leah', [kid('he')])).not.toMatch(/next week|on the mats/);
  });
  it('fallback: no saved value -> the built-in text; a saved one is used, and reset brings the built-in back', () => {
    expect(absenceTemplateSaved.value).toBeNull();
    const builtIn = absenceTemplateNow();
    expect(saveAbsenceTemplate('Aloha {guardian}! {student} was missed {dayword}. See {obj} soon!')).toBe(true);
    expect(localStorage.getItem(ABSENCE_TEMPLATE_KEY)).toBe('Aloha {guardian}! {student} was missed {dayword}. See {obj} soon!');
    expect(absenceText('Leah', [kid('she', 'Lani')])).toBe('Aloha Leah! Lani was missed today. See her soon!');
    expect(saveAbsenceTemplate(null)).toBe(true);
    expect(localStorage.getItem(ABSENCE_TEMPLATE_KEY)).toBeNull();
    expect(absenceTemplateNow()).toBe(builtIn);
    setAbsenceTemplateOverride(null);
  });
  it('placeholder checks and preview', () => {
    expect(templateProblems('')).toEqual(['The message is empty.']);
    expect(templateProblems('Hi {student}')).toEqual(['Add {guardian} so each text greets the guardian by name.']);
    expect(templateProblems('Hi {guardian}, {student} {pronoun}')).toEqual(['Unknown placeholder: {pronoun}.']);
    expect(saveAbsenceTemplate('Hi {student}')).toBe(false); // refused, nothing saved
    expect(localStorage.getItem(ABSENCE_TEMPLATE_KEY)).toBeNull();
    expect(previewAbsence('{greeting} {guardian}: {student}, {obj}, {class}, {dayword}.')).toBe('Aloha Leah: Kai, him, the Mini Ninjas class, today.');
  });
  it('Coach Mode only: the "Edit default message" link is on the missed-student card; the editor explains placeholders, previews live and saves', async () => {
    messages.value = [msg({ id: 'abs', kind: 'absence-checkin', date: todayInStudioTz() })];
    messagesOpen.value = true;
    render(h('div', {}, h(MessagesSheet, {}), h(AbsenceTemplateEditor, {})), host);
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Edit default message')).toBe(false); // not in Coach Mode
    templateEditorOpen.value = true;
    await flush(2);
    expect(host.querySelector('[aria-label="Edit default message"]')).toBeNull(); // the editor refuses outside Coach Mode too
    templateEditorOpen.value = false;
    await act(async () => startCoachSession());
    await flush(2);
    const link = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Edit default message') as HTMLButtonElement;
    expect(link).toBeTruthy();
    await act(async () => link.click());
    await flush(2);
    const dlg = host.querySelector('[aria-label="Edit default message"]')!;
    expect(dlg.textContent).toContain('{guardian}');
    expect(dlg.textContent).toContain('{obj}');
    expect(dlg.textContent).toMatch(/him \/ her from the gender field/);
    expect(host.querySelector('[data-testid="tpl-preview"]')!.textContent).toContain('Aloha Leah, we missed Kai in the Mini Ninjas class today! Hope all is well. I hope to see him back on the mat soon.');
    const ta = dlg.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => { ta.value = 'Aloha {guardian}, we missed {student} {dayword}. Hope to see {obj} soon!'; ta.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(host.querySelector('[data-testid="tpl-preview"]')!.textContent).toContain('Aloha Leah, we missed Kai today. Hope to see him soon!');
    expect(host.querySelector('[data-testid="tpl-preview"]')!.textContent).toContain('Aloha Joy, we missed Ana today. Hope to see her soon!');
    await act(async () => ([...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Save') as HTMLButtonElement).click());
    expect(localStorage.getItem(ABSENCE_TEMPLATE_KEY)).toBe('Aloha {guardian}, we missed {student} {dayword}. Hope to see {obj} soon!');
    expect(templateEditorOpen.value).toBe(false);
  });
});

describe('GDB-25 review: friendly placeholder labels + undo an older bulk skip', () => {
  it('labelledTemplate gives each placeholder its plain label', () => {
    expect(labelledTemplate('Aloha {guardian}, we missed {student} {dayword}. See {obj} {oops}!')).toEqual([
      { text: 'Aloha ' }, { text: '{guardian}', label: "Guardian's first name" }, { text: ', we missed ' }, { text: '{student}', label: "Student's first name" },
      { text: ' ' }, { text: '{dayword}', label: 'Which day' }, { text: '. See ' }, { text: '{obj}', label: 'him / her' }, { text: ' ' }, { text: '{oops}' }, { text: '!' },
    ]);
  });
  it('the editor shows a label next to each {placeholder}, a "Reads as" line in plain words, and a chip tap inserts the placeholder', async () => {
    startCoachSession();
    templateEditorOpen.value = true;
    render(h(AbsenceTemplateEditor, {}), host);
    await flush(2);
    const keys = host.querySelector('[data-testid="tpl-keys"]')!;
    const chips = [...keys.querySelectorAll('.tpl-edit__chip')].map((c) => c.textContent);
    expect(chips).toEqual(["Guardian's first name {guardian}", "Student's first name {student}", 'him / her {obj}', 'Class name {class}', 'Which day {dayword}', 'Greeting {greeting}']);
    const reads = host.querySelector('[data-testid="tpl-reads"]')!;
    expect([...reads.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Greeting', "Guardian's first name", "Student's first name", 'Class name', 'Which day', 'him / her']);
    expect(reads.textContent).not.toContain('{');
    const ta = host.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => { ta.value = 'Hi  !'; ta.dispatchEvent(new Event('input', { bubbles: true })); });
    ta.selectionStart = ta.selectionEnd = 3;
    await act(async () => (keys.querySelector('[aria-label="Insert Guardian\'s first name ({guardian})"]') as HTMLButtonElement).click());
    expect((host.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Hi {guardian} !');
    expect([...host.querySelectorAll('[data-testid="tpl-reads"] mark')].map((m) => m.textContent)).toEqual(["Guardian's first name"]);
  });
  it('an older bulk skip can be undone from the log, not only the newest', async () => {
    messages.value = [msg({ id: 'a', date: '2020-01-01' })];
    const first = skipNotFromToday(todayInStudioTz())!;
    messages.value = [...messages.value, msg({ id: 'b', date: '2020-01-02' })];
    skipNotFromToday(todayInStudioTz());
    render(h(BulkSkipBar, {}), host);
    const older = host.querySelector('.msg-bulk__undoold') as HTMLButtonElement;
    expect(older.textContent).toBe('Undo (1)');
    expect(host.querySelectorAll('.msg-bulk__undoold')).toHaveLength(1); // the newest uses the bar above
    await act(async () => older.click());
    expect(Object.fromEntries(messages.value.map((m) => [m.id, m.status]))).toEqual({ a: 'proposed', b: 'skipped' });
    expect(skipBatches.value.some((x) => x.id === first.id)).toBe(false);
  });
});

describe('queueProposal still feeds the same queue (sanity)', () => {
  it('a lost-found draft is one ProposedMessage', () => {
    const m = queueProposal({ kind: 'lost-found', studentName: 'Kai Test', classLabel: 'Left-behind items', date: '2026-11-30', guardianName: 'Leah Test', guardianPhone: '808-555-0181', text: lf.lostFoundText('https://x.test', { guardianFirst: 'Leah' }) });
    expect(messages.value).toEqual([m]);
    expect(m.text).toContain(PICKUP);
  });
});
