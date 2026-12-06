/** @vitest-environment happy-dom */
// v1.14.6 (Gabe 20 Nov 2026 2:43 PM): Lost & Found INSIDE the end-of-day review (not only the footer button). Made-up names and
// phone numbers; mock API; nothing is sent.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type RosterRow } from '../src/api';
import { messages, messagesOpen, queueProposal, reviewApprove } from '../src/state/messages';
import { reviewerSession, reviewSignInOpen } from '../src/state/review';
import { endOfDayPrompt } from '../src/state/review';
import { officeStatus } from '../src/state/office';
import { elevation, selectedDate, serverRows } from '../src/state/store';
import * as lf from '../src/state/lostFound';
import { EndOfDayBanner, LeftBehindReviewCard, MessagesSheet } from '../src/ui/Messages';
import { LostFoundSheet } from '../src/ui/LostFound';
import { endCoachSession, startCoachSession } from '../src/state/rosterMode';

const row = (id: string, studentId: string, name: string, present: boolean) => ({ id, studentId, studentName: name, firstName: name.split(' ')[0], present, role: 'student', date: selectedDate.value }) as unknown as RosterRow;
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
let host: HTMLElement;
beforeEach(() => {
  vi.restoreAllMocks();
  host = document.createElement('div');
  document.body.appendChild(host);
  messages.value = [];
  lf.closeLostFound();
  officeStatus.value = { enabled: true, lostFound: true } as never;
  elevation.value = { token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
});
afterEach(() => {
  render(null, host);
  host.remove();
  messagesOpen.value = false;
  endOfDayPrompt.value = null;
  officeStatus.value = null;
  endCoachSession('exit');
});

describe('v1.14.6 Lost & Found in the end-of-day review', () => {
  it('the review sheet starts with a "Left-behind items" step that opens the photo sheet (on top of the review)', async () => {
    messagesOpen.value = true;
    render(h('div', {}, h(LostFoundSheet, {}), h(MessagesSheet, {})), host);
    const card = host.querySelector('[data-testid="review-left-behind"]')!;
    expect(card.textContent).toMatch(/Lost & Found/); // GDB-25: the ONE Lost & Found card
    (card.querySelector('button') as HTMLButtonElement).click();
    await flush();
    expect(lf.lostOpen.value).toBe(true);
    expect(host.querySelector('.lf-sheet')).not.toBeNull();
  });
  it('the step is hidden where Lost & Found is off (MIMA_LOST_FOUND)', () => {
    officeStatus.value = { enabled: true, lostFound: false } as never;
    render(h(LeftBehindReviewCard, {}), host);
    expect(host.textContent).toBe('');
  });
  it('the end-of-day banner offers it even when no texts are waiting yet', async () => {
    endOfDayPrompt.value = { date: selectedDate.value, count: 0 };
    startCoachSession(); // the end-of-day banner shows in Coach mode (the review needs it)
    render(h(EndOfDayBanner, {}), host);
    expect(host.textContent).toMatch(/Anything left behind\?/);
    const b = [...host.querySelectorAll('button')].find((x) => x.textContent === 'Left-behind items') as HTMLButtonElement;
    vi.spyOn(api, 'getReviewers').mockResolvedValue({ reviewers: [], smsEnabled: false, testOnly: true });
    b.click();
    await flush();
    expect(lf.lostOpen.value).toBe(true);
    expect(messagesOpen.value).toBe(true);
  });
  it('save from the review (GDB-25): the item is saved, NO card per guardian is made; the one Lost & Found card texts them; nothing is sent', async () => {
    serverRows.value = [row('a1', 's1', 'Kai Test', true), row('a2', 's2', 'Lani Test', true), row('a3', 's3', 'Absent Kid', false)];
    vi.spyOn(api, 'createLostItem').mockResolvedValue({ item: { id: 'lf_demo000001', foundOn: selectedDate.value, createdAt: '', note: '', photos: 0, status: 'unclaimed', claimedBy: null, statusAt: null } });
    vi.spyOn(api, 'uploadLostPhoto').mockResolvedValue({ item: { id: 'lf_demo000001', foundOn: selectedDate.value, createdAt: '', note: '', photos: 1, status: 'unclaimed', claimedBy: null, statusAt: null } });
    vi.spyOn(api, 'getGuardians').mockImplementation(async (id: string) => ({ guardians: [{ name: id === 'a1' ? 'Leah Test' : 'Joy Lee', phone: id === 'a1' ? '808-555-0181' : '808-555-0189' }], pronoun: null }));
    const send = vi.spyOn(api, 'sendSms');
    const review = vi.spyOn(api, 'reviewSend');
    messagesOpen.value = true;
    render(h(MessagesSheet, {}), host);
    lf.lostPhotos.value = [{ blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0])], { type: 'image/jpeg' }), url: '' }];
    expect(await lf.submitLostFound('https://x.test')).toBe(true);
    await flush();
    expect(messages.value.filter((m) => m.kind === 'lost-found')).toHaveLength(0);
    expect(lf.lfDate.value).toBe(selectedDate.value);
    expect(host.querySelectorAll('[data-testid="review-left-behind"]')).toHaveLength(1);
    expect(send).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
  });
  it('a Lost & Found draft cannot be approved without a signed-in reviewer (personal PIN); nothing is sent', async () => {
    const m = queueProposal({ kind: 'lost-found', studentName: 'Kai Test', classLabel: 'Left-behind items', date: selectedDate.value, guardianName: 'Leah Test', guardianPhone: '808-555-0181', text: 'Aloha! Something was left at the studio today. Is it yours? See photos: https://x.test/lost. Mahalo! - Mindful Martial Arts Team' });
    reviewerSession.value = null;
    expect(reviewApprove(m.id)).toBe(false);
    expect(reviewSignInOpen.value).toBe(true);
    expect(messages.value.find((x) => x.id === m.id)!.status).toBe('proposed');
    reviewSignInOpen.value = false;
  });
});
