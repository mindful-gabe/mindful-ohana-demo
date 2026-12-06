/** @vitest-environment happy-dom */
// v1.14.67: the merged Messages list, the Admin Inbox rows for Gabe and Renee, the
// item detail, the TEST-only write controls and Undo. Mock API and a fake Inbox client; made-up people.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxThread } from '../src/api/officeInbox';

const inbox = vi.hoisted(() => ({ threads: [] as unknown[], fail: 0, patch: vi.fn(async () => ({})) }));
vi.mock('../src/api/officeInbox', async (orig) => {
  const real = await orig<typeof import('../src/api/officeInbox')>();
  return {
    ...real,
    createOfficeInboxClient: vi.fn(() => ({
      list: vi.fn(async () => { if (inbox.fail) throw new real.OfficeInboxError(inbox.fail, 'admin_only'); return { threads: inbox.threads, reader: 'gabe' }; }),
      status: vi.fn(async () => ({ enabled: true, baseId: 'appDemoQQnVtsJJwI' })),
      detail: vi.fn(async (id: string) => ({ thread: (inbox.threads as InboxThread[]).find((t) => t.id === id), entries: [], links: [], contact: null })),
      patch: inbox.patch, markRead: vi.fn(async () => ({})), badge: vi.fn(), contacts: vi.fn(), createContact: vi.fn(), createItem: vi.fn(), append: vi.fn(), hideThread: vi.fn(), entryAction: vi.fn(),
    })),
  };
});

import { api } from '../src/api';
import type { ActionItem, ActionItemDetail } from '../src/api';
import { buildMessagesList, inboxPriority, inboxSection, urgentTodayCount } from '../src/domain/messagesList';
import { actionItemDetail, inboxThreads, loadActionItems, messagesList, openActionItem, openActionItemId, openInboxThreadId, resetActionItems, undoClose, undoLastClose, urgentActionItems, writeActionItem } from '../src/state/actionItems';
import { ActionItemDetailSheet, ActionItemsLaterSections, ActionItemsToday, InboxThreadOverlay } from '../src/ui/ActionItems';
import { MessagesSheet } from '../src/ui/Messages';
import { messages, messagesOpen } from '../src/state/messages';
import { officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { elevation } from '../src/state/store';
import { todayInStudioTz } from '../src/domain/dates';

const TODAY = todayInStudioTz();
const shift = (days: number) => new Date(Date.parse(`${TODAY}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const item = (id: string, over: Partial<ActionItem> = {}): ActionItem => ({ id, title: `Item ${id}`, detail: '', studentIds: [], students: [], category: 'Other', priority: 'Normal', neededBy: null, whenDue: null, source: null, assignedTo: null, draftedBy: null, status: 'Open', created: '2026-11-20T00:00:00.000Z', section: 'today', overdue: false, ...over });
const thread = (id: string, over: Partial<InboxThread> = {}): InboxThread => ({ id, kind: 'item', title: `Thread ${id}`, pinned: false, status: 'open', createdAt: '2026-11-20T00:00:00.000Z', createdBy: 'renee', lastEntryAt: new Date().toISOString(), hidden: false, source: 'app', ...over });
const detail = (over: Partial<ActionItemDetail> = {}): ActionItemDetail => ({ ...item('recDemolnJaOeXWwl', { title: 'Call back about class time', category: 'Concern', priority: 'High', students: ['Kid Alpha'] }),
  studentType: 'active student', guardian1: 'Pat Guardian', guardian2: null, guardian1Log: '', guardian2Log: '', aiLog: 'Bot: Pat asked about Tuesdays.', proposedSms: 'Aloha Pat! Tuesday works.',
  proposedActions: 'Move to Tue 3:10', actionReport: '', sentAt: null, quoSent: false, addResponse: '', sendValue: null, actValue: null, ...over });

let host: HTMLDivElement | null = null;
const tick = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (node: preact.VNode) => { host = document.createElement('div'); document.body.appendChild(host); await act(async () => render(node, host!)); await tick(); return host; };
const click = async (sel: string) => { const b = host!.querySelector<HTMLElement>(sel); expect(b, sel).toBeTruthy(); await act(async () => b!.click()); await tick(); };
const signIn = (key: string, first: string, title = 'Coach') => {
  const expiresAt = Date.now() + 60_000;
  reviewerSession.value = { token: `demo-reviewer-${key}`, expiresAt, reviewer: { key, label: `${title} ${first}`, first, title, head: title === 'Head Coach' } };
  elevation.value = { token: 'fixture-coach', role: 'coach', gymId: 'demo', expiresAt };
};
beforeEach(() => { inbox.threads = []; inbox.fail = 0; inbox.patch.mockClear(); officeStatus.value = { enabled: true, actionItems: true, adminPeople: ['gabe', 'renee'] } as never; });
afterEach(async () => {
  if (host) { await act(async () => render(null, host!)); host.remove(); host = null; }
  vi.restoreAllMocks(); resetActionItems(); reviewerSession.value = null; elevation.value = null; officeStatus.value = null; messages.value = []; messagesOpen.value = false; document.body.innerHTML = '';
});

describe('merged list model', () => {
  it('Inbox: priority from urgency; sections; team thread in Today only while unread; never Waiting on parent', () => {
    expect(['critical', 'today', 'week', undefined, 'later'].map((u) => inboxPriority({ urgency: u as never }))).toEqual(['Critical', 'High', 'Normal', 'Normal', 'Low']);
    expect(inboxPriority({ priority: 'urgent' })).toBe('Critical');
    const now = Date.now();
    expect(inboxSection(thread('a'), now, TODAY)).toBe('today'); // blank due
    expect(inboxSection(thread('b', { actionDue: shift(-1) }), now, TODAY)).toBe('today');
    expect(inboxSection(thread('c', { actionDue: shift(3), urgency: 'today' }), now, TODAY)).toBe('today');
    expect(inboxSection(thread('d', { actionDue: shift(3), urgency: 'week' }), now, TODAY)).toBe('upcoming');
    expect(inboxSection(thread('e', { status: 'done', updatedAt: new Date(now - 2 * 3600_000).toISOString() }), now, TODAY)).toBe('closed');
    expect(inboxSection(thread('f', { status: 'done', updatedAt: new Date(now - 30 * 3600_000).toISOString() }), now, TODAY)).toBeNull();
    expect(inboxSection(thread('g', { hidden: true }), now, TODAY)).toBeNull();
    expect(inboxSection(thread('team', { kind: 'team', pinned: true, unread: true }), now, TODAY)).toBe('today');
    expect(inboxSection(thread('team', { kind: 'team', pinned: true, unread: false }), now, TODAY)).toBe('upcoming');
  });
  it('groups in order (… To-do for Gabe, Admin Inbox, Other), team thread first; sort priority, due, then newest Inbox entry', () => {
    const now = Date.now();
    const list = buildMessagesList(
      [item('i1', { category: 'Other' }), item('i2', { category: 'To-do for Gabe' }), item('i3', { category: 'Absence', priority: 'Low' }), item('i4', { category: 'Absence', priority: 'Critical' }), item('i5', { section: 'waiting' })],
      [thread('t1', { urgency: 'later' }), thread('t2', { urgency: 'critical' }), thread('team', { kind: 'team', pinned: true, unread: true, urgency: 'later' })],
      now, TODAY);
    const today = list.find((s) => s.key === 'today')!;
    expect(today.groups.map((g) => g.category)).toEqual(['Absence', 'To-do for Gabe', 'Admin Inbox', 'Other']);
    expect(today.groups[0].rows.map((r) => r.id)).toEqual(['i4', 'i3']);
    expect(today.groups[2].rows.map((r) => r.id)).toEqual(['team', 't2', 't1']);
    expect(list.find((s) => s.key === 'waiting')!.count).toBe(1);
    expect(list.map((s) => s.title)).toEqual(['Today', 'Upcoming', 'Waiting on parent', 'Closed today']);
  });
  it('badge = Today rows that are Critical, High or overdue (Inbox too); an unread Normal thread with a future due adds 0', () => {
    const now = Date.now();
    expect(urgentTodayCount(
      [item('a', { priority: 'High' }), item('b', { priority: 'Normal' }), item('c', { priority: 'Low', overdue: true }), item('d', { priority: 'Critical', section: 'upcoming' })],
      [thread('x', { urgency: 'today', actionDue: shift(2) }), thread('y', { urgency: 'week', actionDue: shift(2), unread: true }), thread('z', { actionDue: shift(-2) })],
      now, TODAY)).toBe(4); // a, c, x (High), z (overdue)
  });
});

describe('Admin Inbox rows only for Gabe and Renee (test 18)', () => {
  it('Gabe: Inbox threads join the list; Milo: none; Inbox refusing (403): Action items only, no error', async () => {
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [item('recDemolnJaOeXWwl', { priority: 'High' })], complete: true, writes: false });
    inbox.threads = [thread('th1', { urgency: 'today' })];
    signIn('gabe', 'Gabe', 'Head Coach');
    await loadActionItems(true);
    expect(inboxThreads.value.map((t) => t.id)).toEqual(['th1']);
    expect(urgentActionItems.value).toBe(2);
    resetActionItems();
    signIn('milo', 'Milo');
    await loadActionItems(true);
    expect(inboxThreads.value).toEqual([]);
    resetActionItems();
    signIn('renee', 'Renee', 'Office');
    inbox.fail = 403;
    await loadActionItems(true);
    expect(inboxThreads.value).toEqual([]);
    expect(messagesList.value.find((s) => s.key === 'today')!.count).toBe(1);
  });
});

describe('Messages sheet (test 12)', () => {
  it('Today first (texts, then Action items); Upcoming / Waiting on parent / Closed today collapsed with counts', async () => {
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ complete: true, writes: false, items: [item('recDemolnJaOeXWwl'), item('recDemoRygDRlDSJd', { section: 'upcoming' }), item('recDemoZIOZpratTZ', { section: 'waiting' }), item('recDemoujXsQXfUlo', { section: 'closed', status: 'Closed' })] });
    signIn('milo', 'Milo');
    await loadActionItems(true);
    messagesOpen.value = true;
    const root = await mount(h(MessagesSheet, {}));
    const body = root.querySelector('.msg-sheet__body')!;
    const order = [...body.querySelectorAll('[data-testid=section-today], .msg-texts, [data-testid=action-items], [data-testid^=section-]')].map((e) => e.getAttribute('data-testid') || e.className);
    expect(order).toEqual(['section-today', 'msg-texts', 'action-items', 'section-upcoming', 'section-waiting', 'section-closed']);
    for (const k of ['upcoming', 'waiting', 'closed']) {
      const d = body.querySelector<HTMLDetailsElement>(`[data-testid=section-${k}]`)!;
      expect(d.open).toBe(false);
      expect(d.querySelector('summary')!.textContent).toMatch(/\(1\)/);
    }
    expect(body.querySelector('.msg-texts [data-testid=review-evaluation]')).toBeTruthy(); // the class evaluation stays in Today's texts
  });
});

describe('item detail (tests 11, 13, 17)', () => {
  it('shows every section; Renee\'s sign-off reads "Aloha, Renee (drafted with some AI help)"; no write buttons when writes are off; Escape closes', async () => {
    vi.spyOn(api, 'getActionItem').mockResolvedValue({ item: detail(), writes: false });
    signIn('renee', 'Renee', 'Office');
    const root = await mount(h(ActionItemDetailSheet, {}));
    await act(async () => { await openActionItem('recDemolnJaOeXWwl'); });
    await tick();
    const d = root.querySelector('[data-testid=ai-detail]')!;
    expect(d.textContent).toContain('Call back about class time');
    expect(d.textContent).toContain('Kid Alpha');
    expect(d.textContent).toContain('Pat Guardian');
    expect(d.querySelector('[data-testid=ai-last-action]')!.textContent).toBe('Nothing yet');
    expect(d.querySelector('[data-testid=ai-log]')!.textContent).toContain('Pat asked about Tuesdays');
    expect(d.querySelector('[data-testid=ai-no-history]')!.textContent).toBe('No messages logged in Airtable yet.');
    expect(d.querySelector('[data-testid=ai-reply]')!.textContent).toBe('Aloha Pat! Tuesday works.\nAloha, Renee (drafted with some AI help)');
    expect(d.textContent).not.toMatch(/Office/);
    expect(d.textContent).toContain('Move to Tue 3:10');
    for (const t of ['ai-save', 'ai-redraft', 'ai-send', 'ai-act', 'ai-close']) expect(d.querySelector(`[data-testid=${t}]`), t).toBeNull();
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await tick();
    expect(openActionItemId.value).toBeNull();
    expect(root.querySelector('[data-testid=ai-detail]')).toBeNull();
  });
  it('LIVE / writes off: no Save, Redraft, Send, Action or Close anywhere (test 17)', () => {
    const src = readFileSync('src/ui/ActionItems.tsx', 'utf8');
    expect(src).toContain('{actionItemsWrites.value && <ReplyBox d={d} />}');
    expect(src).toContain('{actionItemsWrites.value && <SendAndAct d={d} />}');
    expect(src).toMatch(/const canClose = actionItemsWrites\.value &&/);
  });
});

describe('writes on (TEST): Redraft, Send, Close + Undo (tests 15, 16)', () => {
  const on = () => { officeStatus.value = { enabled: true, actionItems: true, actionItemsWrites: true, adminPeople: ['gabe', 'renee'] } as never; };
  it('Redraft: one call with the text and redraft:true; the item then shows "Redraft requested" and the button is disabled', async () => {
    on();
    signIn('gabe', 'Gabe', 'Head Coach');
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [item('recDemolnJaOeXWwl')], complete: true, writes: true });
    vi.spyOn(api, 'getActionItem').mockResolvedValue({ item: detail(), writes: true });
    const w = vi.spyOn(api, 'writeActionItem').mockResolvedValue({ ok: true, id: 'recDemolnJaOeXWwl', item: detail({ addResponse: 'Ask if Jan 5 works', redraftRequested: true }), previousStatus: 'Open' });
    await loadActionItems(true);
    const root = await mount(h(ActionItemDetailSheet, {}));
    await act(async () => { await openActionItem('recDemolnJaOeXWwl'); });
    await tick();
    const ta = root.querySelector<HTMLTextAreaElement>('.ai-detail__reply')!;
    await act(async () => { ta.value = 'Ask if Jan 5 works'; ta.dispatchEvent(new Event('input', { bubbles: true })); });
    await click('[data-testid=ai-redraft]');
    expect(w).toHaveBeenCalledWith('recDemolnJaOeXWwl', { op: 'response', text: 'Ask if Jan 5 works', redraft: true }, 'fixture-coach', 'demo-reviewer-gabe');
    const btn = root.querySelector<HTMLButtonElement>('[data-testid=ai-redraft]')!;
    expect(btn.textContent).toBe('Redraft requested');
    expect(btn.disabled).toBe(true);
    expect(root.textContent).toContain('nothing happens until it is');
  });
  it('Send asks first (and says no text goes out); Close moves it to Closed today with Undo, Undo reopens it', async () => {
    on();
    signIn('gabe', 'Gabe', 'Head Coach');
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [item('recDemolnJaOeXWwl')], complete: true, writes: true });
    vi.spyOn(api, 'getActionItem').mockResolvedValue({ item: detail(), writes: true });
    const w = vi.spyOn(api, 'writeActionItem').mockImplementation(async (_id, write) => ({ ok: true, id: 'recDemolnJaOeXWwl', previousStatus: 'Open',
      item: detail(write.op === 'close' ? { status: 'Closed', section: 'closed' } : write.op === 'send' ? { sendValue: 'Yes, send now', sendRequested: true, recipient: write.recipient } : {}) }));
    const confirm = vi.fn((_m: string) => true);
    vi.stubGlobal('confirm', confirm);
    await loadActionItems(true);
    const root = await mount(h(ActionItemDetailSheet, {}));
    await act(async () => { await openActionItem('recDemolnJaOeXWwl'); });
    await tick();
    await click('[data-testid=ai-send]');
    expect(confirm.mock.calls[0][0]).toMatch(/The app doesn't text anyone/);
    expect(w).toHaveBeenLastCalledWith('recDemolnJaOeXWwl', { op: 'send', recipient: 'Guardian 1' }, 'fixture-coach', 'demo-reviewer-gabe');
    expect(root.querySelector('[data-testid=ai-send-requested]')).toBeTruthy();
    await click('[data-testid=ai-close]');
    expect(w).toHaveBeenLastCalledWith('recDemolnJaOeXWwl', { op: 'close' }, 'fixture-coach', 'demo-reviewer-gabe');
    expect(undoClose.value).toMatchObject({ kind: 'item', id: 'recDemolnJaOeXWwl', prevStatus: 'Open' });
    expect(await undoLastClose()).toBe(true);
    expect(w).toHaveBeenLastCalledWith('recDemolnJaOeXWwl', { op: 'reopen', status: 'Open' }, 'fixture-coach', 'demo-reviewer-gabe');
    vi.unstubAllGlobals();
  });
  it('LIVE with writes on shows Save, Send, Action, Close but no Redraft (TEST only); Send copy says Airtable sends', async () => {
    officeStatus.value = { enabled: true, actionItems: true, actionItemsWrites: true, actionItemsRedraftRequests: false, adminPeople: ['gabe', 'renee'] } as never;
    signIn('gabe', 'Gabe', 'Head Coach');
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [item('recDemolnJaOeXWwl')], complete: true, writes: true });
    vi.spyOn(api, 'getActionItem').mockResolvedValue({ item: detail({ addResponse: 'Tell her no charge' }), writes: true });
    const w = vi.spyOn(api, 'writeActionItem').mockResolvedValue({ ok: true, id: 'recDemolnJaOeXWwl', item: detail({ sendValue: 'Yes, send now' }) } as never);
    const confirm = vi.fn((_m: string) => true);
    vi.stubGlobal('confirm', confirm);
    await loadActionItems(true);
    const root = await mount(h(ActionItemDetailSheet, {}));
    await act(async () => { await openActionItem('recDemolnJaOeXWwl'); });
    await tick();
    for (const id of ['ai-save', 'ai-send', 'ai-act', 'ai-close']) expect(root.querySelector(`[data-testid=${id}]`), id).toBeTruthy();
    expect(root.querySelector('[data-testid=ai-redraft]')).toBeNull();
    expect(root.textContent).not.toContain('then Redraft');
    await click('[data-testid=ai-send]');
    expect(confirm.mock.calls[0][0]).toMatch(/The app doesn't text anyone itself: Airtable's send automation sends the text, if that automation is on\./);
    expect(confirm.mock.calls[0][0]).not.toMatch(/Gabe turns it on/);
    expect(w).toHaveBeenLastCalledWith('recDemolnJaOeXWwl', { op: 'send', recipient: 'Guardian 1' }, 'fixture-coach', 'demo-reviewer-gabe');
  });
  it('Job A: the detail shows the Send state in plain words (new option names), never a Send button while one is set', async () => {
    on();
    signIn('gabe', 'Gabe', 'Head Coach');
    for (const [value, want] of [['Blocked - not on test list', /Not sent: a guardian is not on the test list/], ['Error - No Number', /no phone number on file/], ['...Sending (or stalled / failed)', /check the SMS send log/], ['Send Now', /Send requested \(Both\)/]] as const) {
      vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [item('recDemolnJaOeXWwl')], complete: true, writes: true });
      vi.spyOn(api, 'getActionItem').mockResolvedValue({ item: detail({ sendValue: value, recipient: 'Both' }), writes: true });
      await loadActionItems(true);
      const root = await mount(h(ActionItemDetailSheet, {}));
      await act(async () => { await openActionItem('recDemolnJaOeXWwl'); });
      await tick();
      const tag = root.querySelector('[data-testid=ai-send-requested]');
      expect(tag?.textContent, value).toMatch(want);
      expect(tag?.getAttribute('data-state')).toBe(value);
      expect(root.querySelector('[data-testid=ai-send]')).toBeNull();
      await act(async () => render(null, host!)); host!.remove(); host = null; resetActionItems();
    }
  });
  it('writes need the coach\'s own PIN: no personal session -> the PIN sheet is asked, nothing written if cancelled', async () => {
    on();
    signIn('gabe', 'Gabe', 'Head Coach');
    reviewerSession.value = null;
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [item('recDemolnJaOeXWwl')], complete: true, writes: true });
    const w = vi.spyOn(api, 'writeActionItem');
    await loadActionItems(true);
    const personal = await import('../src/state/personal');
    const p = writeActionItem('recDemolnJaOeXWwl', { op: 'close' });
    await tick();
    expect(personal.personalPinAsk.value?.why).toBe('to close this item');
    personal.finishPersonalAsk(null);
    expect(await p).toBe(false);
    expect(w).not.toHaveBeenCalled();
  });
});

describe('Inbox rows from the list (test 22)', () => {
  it('tap opens the existing thread view inside Messages; Close writes only status done, Undo status open; the team thread has no Close', async () => {
    officeStatus.value = { enabled: true, actionItems: true, actionItemsWrites: true, adminPeople: ['gabe', 'renee'] } as never;
    signIn('gabe', 'Gabe', 'Head Coach');
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [], complete: true, writes: true });
    inbox.threads = [thread('th1', { urgency: 'today' }), thread('team', { kind: 'team', pinned: true, unread: true, title: 'Renee ↔ Gabe' })];
    await loadActionItems(true);
    const root = await mount(h('div', null, h(ActionItemsToday, {}), h(InboxThreadOverlay, {})));
    const rows = [...root.querySelectorAll('[data-testid=inbox-row]')];
    expect(rows.map((r) => r.querySelector('.action-item__title')!.textContent)).toEqual(['Renee ↔ Gabe', 'Thread th1']);
    expect(rows[0].querySelector('[data-testid=inbox-row-close]')).toBeNull();
    await act(async () => rows[1].querySelector<HTMLButtonElement>('.action-item__open')!.click());
    await tick();
    expect(openInboxThreadId.value).toBe('th1');
    expect(root.querySelector('[data-testid=inbox-thread]')).toBeTruthy();
    openInboxThreadId.value = null;
    await tick();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await act(async () => rows[1].querySelector<HTMLButtonElement>('[data-testid=inbox-row-close]')!.click());
    await tick();
    expect(inbox.patch).toHaveBeenCalledWith('th1', { status: 'done' });
    expect(await undoLastClose()).toBe(true);
    expect(inbox.patch).toHaveBeenLastCalledWith('th1', { status: 'open' });
    expect(fetchSpy).not.toHaveBeenCalled(); // no Airtable, no Quo, no /api/sms, no webhook from the list
  });
  it('the standalone Admin Inbox screen is still in the Admin sidebar (test 23)', () => {
    expect(readFileSync('src/admin/adminSidebarModel.ts', 'utf8')).toContain("destination: 'office-inbox'");
  });
});

describe('later sections render', () => {
  it('Upcoming / Waiting / Closed today show their rows when opened; empty ones say "Nothing here."', async () => {
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ complete: true, writes: false, items: [item('recDemoRygDRlDSJd', { section: 'upcoming', title: 'Order uniforms' })] });
    signIn('milo', 'Milo');
    await loadActionItems(true);
    const root = await mount(h(ActionItemsLaterSections, {}));
    expect(root.querySelector('[data-testid=section-upcoming]')!.textContent).toContain('Order uniforms');
    expect(root.querySelector('[data-testid=section-waiting]')!.textContent).toContain('Nothing here.');
    void actionItemDetail;
  });
});

describe('keyboard: the detail over Messages', () => {
  it('Escape closes the detail first, then a second Escape closes Messages', async () => {
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [item('recDemolnJaOeXWwl')], complete: true, writes: false });
    vi.spyOn(api, 'getActionItem').mockResolvedValue({ item: detail(), writes: false });
    signIn('milo', 'Milo');
    await loadActionItems(true);
    messagesOpen.value = true;
    const root = await mount(h(MessagesSheet, {}));
    await act(async () => root.querySelector<HTMLButtonElement>('[data-testid=action-item] .action-item__open')!.click());
    await tick();
    expect(root.querySelector('[data-testid=ai-detail]')).toBeTruthy();
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await tick();
    expect(root.querySelector('[data-testid=ai-detail]')).toBeNull();
    expect(messagesOpen.value).toBe(true);
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await tick();
    expect(messagesOpen.value).toBe(false);
  });
});
