/** @vitest-environment happy-dom */
// v1.9.0: the iPad side of the end-of-day review: personal sign-in, one approval per text, signed sends.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../src/api';
import { approvedByMe, editText, messages, queueProposal, reviewApprove, reviewSend, sendAllApproved, unapprove } from '../src/state/messages';
import { activeReviewer, endReview, reviewerSession, reviewersInfo, reviewSignInOpen, signInReviewer } from '../src/state/review';
import { ReviewSignInSheet } from '../src/ui/Messages';

const MILO = { key: 'milo', label: 'Coach Milo', title: 'Coach', first: 'Milo', head: false };
const GABE = { key: 'gabe', label: 'Head Coach Gabe', title: 'Head Coach', first: 'Gabe', head: true };
const add = (name = 'Finn Rowan', phone = '(808) 555-0142') =>
  queueProposal({ kind: 'miss-you', studentName: name, classLabel: 'Tue 4pm', date: '2026-11-18', guardianName: 'Nora Rowan', guardianPhone: phone, text: `Aloha Nora, we miss ${name.split(' ')[0]}! - Mindful Martial Arts team` });
const as = (r: typeof MILO) => (reviewerSession.value = { token: `tok-${r.key}`, expiresAt: Date.now() + 1_800_000, reviewer: r });

beforeEach(() => {
  messages.value = [];
  try { localStorage.clear(); } catch { /* */ }
  reviewersInfo.value = { reviewers: [GABE, MILO], smsEnabled: true, testOnly: true };
  reviewerSession.value = null;
  reviewSignInOpen.value = false;
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('§33 review on the iPad', () => {
  it('approving needs a personal sign-in first; the approval records who and when', () => {
    const m = add();
    expect(reviewApprove(m.id)).toBe(false);
    expect(reviewSignInOpen.value).toBe(true);
    expect(messages.value[0].status).toBe('proposed');
    as(MILO);
    expect(reviewApprove(m.id)).toBe(true);
    expect(messages.value[0]).toMatchObject({ status: 'approved', approvedBy: 'milo', approvedByLabel: 'Coach Milo' });
    expect(messages.value[0].approvedAt).toMatch(/^\d{4}-/);
  });
  it('editing keeps the original for the audit and clears the approval', () => {
    const m = add();
    as(MILO);
    reviewApprove(m.id);
    editText(m.id, 'Aloha Nora, we miss Finn at class! - Mindful Martial Arts team');
    expect(messages.value[0]).toMatchObject({ status: 'proposed', approvedBy: undefined, originalText: 'Aloha Nora, we miss Finn! - Mindful Martial Arts team' });
    reviewApprove(m.id);
    unapprove(m.id);
    expect(messages.value[0].approvedBy).toBeUndefined();
  });
  it('only the reviewer who approved a text can send it; the server signature comes back and is kept', async () => {
    const m = add();
    as(GABE);
    reviewApprove(m.id);
    as(MILO);
    const spy = vi.spyOn(api, 'reviewSend').mockResolvedValue({ id: 'ACm1', status: 'queued', sentAt: '2026-11-19T05:31:00.000Z', finalText: 'x\n- Coach Gabe (drafted with AI help)', reviewer: 'Head Coach Gabe' });
    expect(await reviewSend(m.id, false, true)).toBe('failed');
    expect(spy).not.toHaveBeenCalled();
    as(GABE);
    expect(await reviewSend(m.id)).toBe('sent');
    expect(spy).toHaveBeenCalledTimes(1);
    const [req, token] = spy.mock.calls[0];
    expect(token).toBe('tok-gabe');
    expect(req).toMatchObject({ to: '+18085550142', kind: 'miss-you', student: 'Finn Rowan' });
    expect(req.approvedAt).toBeTruthy();
    expect(messages.value[0]).toMatchObject({ status: 'sent', sentVia: 'app', sentBy: 'Head Coach Gabe', quoId: 'ACm1' });
  });
  it('"Send all I approved" sends only texts this reviewer approved one by one, and stops at a failure', async () => {
    const a = add('Ana One', '(808) 555-0101');
    const b = add('Ben Two', '(808) 555-0102');
    const c = add('Cy Three', '(808) 555-0103');
    add('Dee Four', '(808) 555-0104'); // never approved
    as(MILO);
    reviewApprove(a.id);
    reviewApprove(b.id);
    reviewApprove(c.id);
    expect(approvedByMe()).toHaveLength(3);
    const spy = vi.spyOn(api, 'reviewSend')
      .mockResolvedValueOnce({ id: '1', status: 'queued', sentAt: 'now', finalText: 'a', reviewer: 'Coach Milo' })
      .mockRejectedValueOnce(new ApiError(502, 'quo_failed', 'Quo refused'))
      .mockResolvedValueOnce({ id: '3', status: 'queued', sentAt: 'now', finalText: 'c', reviewer: 'Coach Milo' });
    const out = await sendAllApproved();
    expect(out).toEqual({ sent: 1, skipped: 0, failed: 1 });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(messages.value.filter((m) => m.status === 'sent')).toHaveLength(1);
    expect(messages.value.find((m) => m.studentName === 'Dee Four')!.status).toBe('proposed');
  });
  it('a sign-in session can end and expires', async () => {
    vi.spyOn(api, 'reviewerAuth').mockResolvedValue({ token: 't', expiresAt: Date.now() + 1000, reviewer: MILO });
    expect((await signInReviewer('milo', '1234')).ok).toBe(true);
    expect(activeReviewer.value?.label).toBe('Coach Milo');
    endReview();
    expect(activeReviewer.value).toBeNull();
    vi.spyOn(api, 'reviewerAuth').mockRejectedValue(new ApiError(401, 'bad_pin', 'That PIN is not right.'));
    expect(await signInReviewer('milo', '0000')).toEqual({ ok: false, message: 'That PIN is not right.' });
  });
  it('the sign-in sheet lists reviewers by name, then asks for that person\'s PIN', async () => {
    reviewSignInOpen.value = true;
    const host = document.createElement('div');
    document.body.appendChild(host);
    render(h(ReviewSignInSheet, {}), host);
    const who = [...host.querySelectorAll('.coach-tile')].map((b) => b.textContent); // v1.14.137: photo tiles
    expect(who).toEqual(['GGabeHead Coach', 'MMiloCoach']);
    (host.querySelectorAll('.coach-tile')[1] as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 20));
    expect(host.textContent).toContain('Coach Milo: your passcode');
    expect(host.textContent).toContain('not the studio passcode or the shared coach passcode');
    render(null, host);
  });
});
