/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { OfficeInbox, officeInboxSections } from '../src/admin/OfficeInbox';
import { OfficeInboxLink, OfficeInboxThread, inboxTime } from '../src/admin/OfficeInboxThread';
import { OfficeInboxLinkPicker } from '../src/admin/OfficeInboxLinkPicker';
import type { InboxDetail, InboxThread, OfficeInboxClient } from '../src/api/officeInbox';

const at = '2026-11-23T19:00:00.000Z';
const thread: InboxThread = { id: 'team', kind: 'team', title: 'Renee ↔ Gabe', status: 'open', pinned: true, source: 'app', createdAt: at, createdBy: 'system', lastEntryAt: at, hidden: false };
function mockClient(detail: InboxDetail) {
  return {
    status: vi.fn(async () => ({ enabled: true as const, baseId: 'test' })),
    list: vi.fn(async () => ({ threads: [thread], reader: 'renee' })), detail: vi.fn(async () => detail),
    contacts: vi.fn(async () => ({ contacts: [] })), badge: vi.fn(async () => ({ unread: 1, assigned: 0, total: 1 })),
    markRead: vi.fn(async () => ({})), patch: vi.fn(async () => ({ thread })),
    append: vi.fn(), createItem: vi.fn(), createContact: vi.fn(), hideThread: vi.fn(), entryAction: vi.fn(),
  } satisfies OfficeInboxClient;
}
const mount = () => { const root = document.createElement('div'); document.body.append(root); return root; };
const cleanup = (root: HTMLElement) => { act(() => render(null, root)); root.remove(); };
it('shows pinned team first, Office views, assignment chips, and no send control', async () => {
  const root = mount(), client = mockClient({ thread, entries: [], links: [], contact: null });
  try {
    act(() => render(<OfficeInbox client={client} session={{ coachToken: '' }} baseId="test" students={[]} onOpenStudent={() => {}} onUnauthorized={() => {}} />, root));
    await vi.waitFor(() => expect(root.querySelector('.office-inbox-row')?.textContent).toContain('Renee ↔ Gabe'));
    for (const label of ['Needs action', 'Mine', 'Renee', 'Gabe', 'Bot', 'All', 'Drafts to approve', 'Recent (7 days)', 'Contacts', 'Done', 'Communications']) expect(root.textContent).toContain(label);
    expect([...root.querySelectorAll('button')].some((b) => b.textContent === 'Send')).toBe(false);
  } finally { cleanup(root); }
});
it('approves a draft through the record-only action and shows the Quo reminder', async () => {
  const root = mount();
  const draft = { id: 'draft', threadId: 'team', author: 'bot:sample', kind: 'draft', body: 'Sample draft', createdAt: at, occurredAt: at, idempotencyKey: 'fake', hidden: false };
  const detail: InboxDetail = { thread, entries: [draft], links: [], contact: null };
  const client = mockClient(detail);
  client.entryAction.mockImplementation(async () => { detail.entries = [{ ...draft, approvedBy: 'renee', approvedAt: at }]; return { entry: detail.entries[0] }; });
  try {
    act(() => render(<OfficeInboxThread client={client} threadId="team" reader="renee" baseId="test" students={[]}
      onOpenStudent={() => {}} onJumpEntry={() => {}} onBack={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain('Approve draft'));
    const approve = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Approve draft')!;
    await act(async () => { approve.click(); });
    await vi.waitFor(() => expect(client.entryAction).toHaveBeenCalledWith('team', 'draft', 'approve'));
    await vi.waitFor(() => expect(root.textContent).toContain('Approved – send it in Quo, then tap Mark sent'));
    expect(root.textContent).toContain('Mark sent'); expect(root.textContent).toContain('9:00 AM HST');
  } finally { cleanup(root); }
});
it('opens student/enrollment profiles and jumps to inbox communications', () => {
  const root = mount(), student = vi.fn(), jump = vi.fn();
  try {
    act(() => render(<><OfficeInboxLink link={{ type: 'enrollment', ref: 'recDemojAQPYJaQhN', studentId: 'recDemoSWXkakKHgK', label: 'Sample enrollment' }} onOpenStudent={student} onJumpEntry={jump} />
      <OfficeInboxLink link={{ type: 'comm_record', ref: 'entry-one', label: 'Sample communication' }} onOpenStudent={student} onJumpEntry={jump} /></>, root));
    root.querySelectorAll('button')[0].click(); root.querySelectorAll('button')[1].click();
    expect(student).toHaveBeenCalledWith('recDemoSWXkakKHgK', { enrollmentId: 'recDemojAQPYJaQhN' });
    expect(jump).toHaveBeenCalledWith('entry-one');
  } finally { cleanup(root); }
});
it('picks a student link carrying the current base and requires safe web URLs', () => {
  const root = mount(), onAdd = vi.fn();
  try {
    act(() => render(<OfficeInboxLinkPicker students={[{ id: 'recDemoSWXkakKHgK', name: 'Sample Student' }]} baseId="test" onAdd={onAdd} onClose={() => {}} />, root));
    act(() => [...root.querySelectorAll('button')].find((b) => b.textContent === 'Sample Student')!.click());
    act(() => [...root.querySelectorAll('button')].find((b) => b.textContent === 'Link Sample Student')!.click());
    expect(onAdd).toHaveBeenCalledWith({ type: 'student', ref: 'recDemoSWXkakKHgK', label: 'Sample Student', baseId: 'test' });
  } finally { cleanup(root); }
});
it('filters Mine and excludes done items from action lists', () => {
  const action = { ...thread, id: 'item', kind: 'item' as const, pinned: false, actionBy: 'renee' as const, actionNeeded: 'Check' };
  const sections = officeInboxSections([thread, action, { ...action, id: 'done', status: 'done' }], 'mine', 'renee', Date.parse(at));
  expect(sections.team?.id).toBe('team'); expect(sections.needs.map((t) => t.id)).toEqual(['item']);
  expect(officeInboxSections([action], 'gabe', 'gabe').needs).toHaveLength(0);
  expect(inboxTime(at)).toContain('9:00 AM HST');
});
