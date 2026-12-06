/** @vitest-environment happy-dom */
// v1.14.65: AI drafts in Messages and the Admin Inbox show "Copy reply", "Open in Quo" and the
// sign-off "Aloha, <staff name> (drafted with some AI help)". A hand-edited draft signs without the AI note. Made-up people.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inboxReplyText, isAiAuthor, signReviewedText as clientSign } from '../src/domain/reviewSignature';
// @ts-expect-error plain .mjs server module
import { signReviewedText as serverSign } from '../server/reviewers.mjs';
import { aiRewriteMessage, editText, messages, messagesOpen, type ProposedMessage } from '../src/state/messages';
import { MessagesSheet } from '../src/ui/Messages';
import { reviewerSession } from '../src/state/review';
import { OfficeInboxThread } from '../src/admin/OfficeInboxThread';
import type { InboxDetail, InboxThread, OfficeInboxClient } from '../src/api/officeInbox';
import { api } from '../src/api';
import { elevation } from '../src/state/store';

const MILO = { key: 'milo', title: 'Coach', first: 'Milo' };
const miloReviewer = { key: 'milo', label: 'Coach Milo', first: 'Milo', title: 'Coach', head: false };
afterEach(() => { messages.value = []; messagesOpen.value = false; reviewerSession.value = null; elevation.value = null; vi.restoreAllMocks(); document.body.innerHTML = ''; });

describe('the sign-off', () => {
  it('AI draft: "Aloha, Coach Milo (drafted with some AI help)"; hand-edited: "Aloha, Coach Milo"; app == server', () => {
    for (const t of ['See you Tuesday!', 'See you Tuesday! - Mindful Martial Arts team', 'See you Tuesday!\n- Coach Milo (drafted with AI help)', 'See you Tuesday!\nAloha, Coach Milo (drafted with some AI help)']) {
      expect(serverSign(t, MILO)).toBe('See you Tuesday!\nAloha, Coach Milo (drafted with some AI help)');
      expect(clientSign(t, miloReviewer)).toBe(serverSign(t, MILO));
      expect(serverSign(t, MILO, undefined, null, true)).toBe('See you Tuesday!\nAloha, Coach Milo');
      expect(clientSign(t, miloReviewer, undefined, null, true)).toBe('See you Tuesday!\nAloha, Coach Milo');
    }
    expect(serverSign('We missed Noah!', { key: 'gabe', title: 'Head Coach', first: 'Gabe' }, undefined, 'absence-checkin')).toBe('We missed Noah!\nAloha, Coach Gabe (drafted with some AI help)');
  });
  it('Inbox: a bot draft gets the AI note, a person\'s draft does not', () => {
    expect(isAiAuthor('bot')).toBe(true);
    expect(isAiAuthor('bot:airtable')).toBe(true);
    expect(isAiAuthor('renee')).toBe(false);
    expect(inboxReplyText('Thanks for letting us know!', 'Renee', true)).toBe('Thanks for letting us know!\nAloha, Renee (drafted with some AI help)');
    expect(inboxReplyText('Thanks for letting us know!', 'Renee', false)).toBe('Thanks for letting us know!\nAloha, Renee');
  });
});

const card = (over: Partial<ProposedMessage> = {}): ProposedMessage => ({
  id: 'm1', kind: 'why-absent', rowId: 'recDemoCECyvsZdPY', studentName: 'Sample Kid', classLabel: 'Mon 3:10pm Mini Ninjas', date: '2026-11-23',
  guardianName: 'Pat Guardian', guardianPhone: '+18085550100', text: 'Aloha Pat, we missed Sample today. Is everything alright?', prevText: null,
  status: 'approved', createdAt: Date.now(), note: '', approvedBy: 'milo', approvedByLabel: 'Coach Milo', approvedAt: new Date().toISOString(), ...over,
}) as ProposedMessage;

describe('Messages: Copy reply, Open in Quo and the sign-off on the card', () => {
  const show = async () => {
    const host = document.createElement('div'); document.body.appendChild(host);
    messagesOpen.value = true;
    await act(async () => render(h(MessagesSheet, {}), host));
    return host;
  };
  it('an AI draft: the sign-off with the AI note; Copy reply copies it; Open in Quo carries it', async () => {
    reviewerSession.value = { token: 'demo-reviewer-milo', expiresAt: Date.now() + 60_000, reviewer: miloReviewer };
    messages.value = [card()];
    const host = await show();
    expect(host.querySelector('[data-testid=msg-signoff]')?.textContent).toBe('Signed: Aloha, Coach Milo (drafted with some AI help)');
    const quo = host.querySelector<HTMLAnchorElement>('[data-testid=msg-open-quo]')!;
    expect(decodeURIComponent(quo.href)).toContain('Is everything alright?\nAloha, Coach Milo (drafted with some AI help)');
    const write = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    await act(async () => { host.querySelector<HTMLButtonElement>('[data-testid=msg-copy-reply]')!.click(); });
    expect(host.querySelector('[data-testid=msg-copy-reply]')?.textContent?.trim()).toBe('Copy reply');
    expect(write).toHaveBeenCalledWith('Aloha Pat, we missed Sample today. Is everything alright?\nAloha, Coach Milo (drafted with some AI help)');
  });
  it('typed by hand: no AI note; an AI rewrite brings it back', async () => {
    messages.value = [card({ status: 'proposed', approvedBy: undefined, approvedByLabel: undefined, approvedAt: undefined })];
    // v1.14.68 (MED-4): a light edit keeps the AI note; a real rewrite (half or more of the words new) drops it
    editText('m1', 'Aloha Pat, we missed Sample today! Is everything alright?');
    expect(messages.value[0].handEdited).toBe(false);
    editText('m1', 'Hi Pat, hope your week is going well. Can you call me when you get a chance?');
    expect(messages.value[0].handEdited).toBe(true);
    reviewerSession.value = { token: 'demo-reviewer-milo', expiresAt: Date.now() + 60_000, reviewer: miloReviewer };
    let host = await show();
    expect(host.querySelector('[data-testid=msg-signoff]')?.textContent).toBe('Signed: Aloha, Coach Milo');
    render(null, host);
    elevation.value = { token: 'fixture-coach', role: 'coach', gymId: 'demo', expiresAt: Date.now() + 60_000 };
    vi.spyOn(api, 'aiRewrite').mockResolvedValue('Aloha Pat, we missed Sample today!');
    expect(await aiRewriteMessage('m1', 'shorter')).toBe(true);
    expect(messages.value[0].handEdited).toBe(false);
    host = await show();
    expect(host.querySelector('[data-testid=msg-signoff]')?.textContent).toBe('Signed: Aloha, Coach Milo (drafted with some AI help)');
  });
});

describe('Admin Inbox: draft replies', () => {
  const at = '2026-11-26T19:00:00.000Z';
  const thread: InboxThread = { id: 't1', kind: 'item', title: 'Pat asked about Tuesday', status: 'open', pinned: false, source: 'bot', createdAt: at, createdBy: 'bot', lastEntryAt: at, hidden: false };
  const client = (detail: InboxDetail) => ({
    status: vi.fn(), list: vi.fn(), detail: vi.fn(async () => detail), contacts: vi.fn(), badge: vi.fn(), markRead: vi.fn(async () => ({})),
    patch: vi.fn(), append: vi.fn(), createItem: vi.fn(), createContact: vi.fn(), hideThread: vi.fn(), entryAction: vi.fn(),
  }) as unknown as OfficeInboxClient;
  it('a bot draft: sign-off with the AI note, Copy reply, Open in Quo (prefilled to the contact); a person\'s draft: no AI note', async () => {
    const detail: InboxDetail = { thread, links: [], contact: { id: 'c1', name: 'Pat Guardian', phone: '808-555-0100' }, entries: [
      { id: 'e1', threadId: 't1', author: 'bot:airtable', kind: 'draft', body: 'Yes, Tuesday works. See you then!', createdAt: at, occurredAt: at, idempotencyKey: 'k1', hidden: false },
      { id: 'e2', threadId: 't1', author: 'renee', kind: 'draft', body: 'Tuesday at 3:10 works great.', createdAt: at, occurredAt: at, idempotencyKey: 'k2', hidden: false },
    ] };
    const root = document.createElement('div'); document.body.append(root);
    act(() => render(<OfficeInboxThread client={client(detail)} threadId="t1" reader="renee" baseId="test" students={[]}
      onOpenStudent={() => {}} onJumpEntry={() => {}} onBack={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />, root));
    await vi.waitFor(() => expect(root.querySelectorAll('[data-testid=inbox-signoff]')).toHaveLength(2));
    const [ai, own] = [...root.querySelectorAll('[data-testid=inbox-signoff]')].map((e) => e.textContent);
    expect(ai).toBe('Signed: Aloha, Renee (drafted with some AI help)');
    expect(own).toBe('Signed: Aloha, Renee');
    expect([...root.querySelectorAll('[data-testid=inbox-copy-reply]')].map((b) => b.textContent)).toEqual(['Copy reply', 'Copy reply']);
    const quo = root.querySelector<HTMLAnchorElement>('[data-testid=inbox-open-quo]')!;
    expect(quo.textContent).toContain('Open in Quo');
    expect(decodeURIComponent(quo.getAttribute('href')!)).toContain('See you then!\nAloha, Renee (drafted with some AI help)');
    act(() => render(null, root));
  });
});
