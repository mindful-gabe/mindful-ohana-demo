/** @vitest-environment happy-dom */
// v1.14.117 (FAMILY_FLAG_MESSAGES): the family's Messages screen. The thread (own messages, posted replies, "Waiting for a reply"),
// sending a new message, and the plain promise that replies show here, not by text or email. Mock API; made-up messages.
import fs from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type FamilyMessage } from '../../src/family/api';
import { config } from '../../src/family/store';
import { MessagesScreen } from '../../src/family/Messages';

const msgs: FamilyMessage[] = [
  { id: 'frq_aaaaaaaaaaaaaaaaaaaa', at: '2026-11-24T20:00:00Z', text: 'Is there class on Thanksgiving?', topic: 'general', status: 'done', reply: { text: 'Closed on Thanksgiving. See you Friday!', at: '2026-11-24T22:00:00Z' } },
  { id: 'frq_bbbbbbbbbbbbbbbbbbbb', at: '2026-11-25T18:00:00Z', text: 'Can Kai try the Thursday class?', topic: 'general', status: 'new', reply: null },
];
let host: HTMLElement | null = null;
afterEach(async () => { if (host) { await act(async () => render(null, host!)); host.remove(); host = null; } config.value = null; vi.restoreAllMocks(); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('Messages screen', () => {
  it('shows the thread, posted replies and what is still waiting; sends a new message', async () => {
    config.value = { flags: { messages: true }, studio: { adminName: 'Renee' } } as never;
    vi.spyOn(api, 'messages').mockResolvedValue({ messages: msgs });
    const send = vi.spyOn(api, 'sendMessage').mockResolvedValue({ message: { id: 'frq_cccccccccccccccccccc', at: '2026-11-25T19:00:00Z', text: 'Thank you!', topic: 'general', status: 'new', reply: null } });
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(MessagesScreen, {}), host!));
    await flush();
    expect(host.textContent).toMatch(/Replies show up here \(not by text or email\)/);
    expect(host.querySelectorAll('[data-testid=message-reply]')).toHaveLength(1);
    expect(host.textContent).toMatch(/Waiting for a reply/);
    const box = host.querySelector('textarea')!;
    await act(async () => { box.value = 'Thank you!'; box.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid=message-send]')!.click(); });
    await flush();
    expect(send).toHaveBeenCalledWith('Thank you!');
    expect(host.textContent).toMatch(/Sent to the studio\. Renee or a coach replies here\./);
    expect(host.querySelectorAll('.f-msgs__bubble--me')).toHaveLength(3);
  });
  it('the staff desk offers Post in app for in-app messages (no text / email chips there)', () => {
    const src = fs.readFileSync('src/family/Staff.tsx', 'utf8');
    expect(src).toMatch(/r\.replyChannel === 'app' \? \(/);
    expect(src).toMatch(/staffApi\.postMessageInApp\(r\.id, who\)/);
    expect(src).toMatch(/\{emailOn && r\.replyChannel !== 'app' && \(/);
  });
});
