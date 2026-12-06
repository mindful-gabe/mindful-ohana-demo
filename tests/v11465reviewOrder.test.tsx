/** @vitest-environment happy-dom */
// v1.14.65: in the end-of-class review, the absence / check-in text cards sit ABOVE the class
// evaluation; the other texts (trial follow-ups, family updates, ...) come after it. Made-up students.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { isAbsenceOrCheckinCard, messages, messagesOpen, type ProposedMessage } from '../src/state/messages';
import { MessagesSheet } from '../src/ui/Messages';

const card = (id: string, kind: ProposedMessage['kind'], over: Partial<ProposedMessage> = {}): ProposedMessage => ({
  id, kind, rowId: `recROW0000000000${id.slice(-1)}`, studentName: `Kid ${id}`, classLabel: 'Mon 3:10pm Mini Ninjas', date: '2026-11-23',
  guardianName: 'Pat Guardian', guardianPhone: '+18085550100', text: `Text for ${id}`, prevText: null, status: 'proposed', createdAt: Date.now(), note: '', ...over,
}) as ProposedMessage;
afterEach(() => { messages.value = []; messagesOpen.value = false; document.body.innerHTML = ''; });

describe('end-of-class review order', () => {
  it('absence and check-in cards are above the class evaluation; trial follow-ups are below it', async () => {
    messages.value = [card('t1', 'trial-followup'), card('a1', 'absence-checkin'), card('w1', 'why-absent'), card('r1', 'retention-checkin'), card('f1', 'family-update')];
    messagesOpen.value = true;
    const host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(MessagesSheet, {}), host));
    const body = host.querySelector('.msg-sheet__body')!;
    const order = [...body.querySelectorAll('.msg-card, [data-testid=review-evaluation]')].map((e) => e.matches('[data-testid=review-evaluation]') ? 'EVAL' : e.querySelector('.msg-card__meta')!.textContent!.split(' · ')[0]);
    const evalAt = order.indexOf('EVAL');
    expect(evalAt).toBeGreaterThan(0);
    expect(order.slice(0, evalAt).sort()).toEqual(['Kid a1', 'Kid r1', 'Kid w1']);
    expect(order.slice(evalAt + 1).sort()).toEqual(['Kid f1', 'Kid t1']);
  });
  it('which cards count as absence / check-in', () => {
    for (const k of ['absence-checkin', 'why-absent', 'miss-you', 'retention-checkin'] as const) expect(isAbsenceOrCheckinCard(card('x1', k))).toBe(true);
    expect(isAbsenceOrCheckinCard(card('x2', 'trial-followup', { weekAbsence: true }))).toBe(true);
    for (const k of ['trial-followup', 'family-update', 'why-present', 'lost-found', 'parent-note'] as const) expect(isAbsenceOrCheckinCard(card('x3', k))).toBe(false);
  });
});
