/** @vitest-environment happy-dom */
// v1.14.1: the bot answers a feedback item with the server-only secret; only the coach who sent it
// sees the reply (App feedback > My feedback and replies, personal PIN). Made-up PINs, names and text only.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/state/personal', () => ({
  requirePersonalCoach: vi.fn(async () => ({ coach: { key: 'milo', label: 'Coach Milo', title: 'Coach', first: 'Milo', head: false }, token: 'personal-token' })),
  personalPinAsk: { value: null },
  finishPersonalAsk: () => undefined,
}));
import { api } from '../src/api';

describe('App feedback > My feedback and replies', () => {
  it('loads behind the personal PIN and shows each reply (or "No reply yet")', async () => {
    vi.spyOn(api, 'myFeedback').mockResolvedValue([
      { id: 'fb_1', at: '2026-11-20T18:00:00Z', kind: 'bug', text: 'The footer overlaps on my phone', screen: 'roster', replies: [{ at: '2026-11-20T19:00:00Z', text: 'Fixed in v1.14.0.', by: 'Claude Code' }] },
      { id: 'fb_2', at: '2026-11-20T18:30:00Z', kind: 'idea', text: 'Bigger belts please', screen: 'roster', replies: [] },
    ]);
    const { FeedbackSheet, feedbackOpen } = await import('../src/ui/FeedbackSheet');
    const host = document.createElement('div');
    document.body.appendChild(host);
    feedbackOpen.value = true;
    render(h(FeedbackSheet, {}), host);
    await new Promise((r) => setTimeout(r, 0));
    ([...host.querySelectorAll('button')].find((b) => b.textContent === 'My feedback and replies') as HTMLButtonElement).click();
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    expect(host.querySelector('.feedback__reply')!.textContent).toBe('Claude Code: Fixed in v1.14.0.');
    expect(host.textContent).toContain('No reply yet.');
    feedbackOpen.value = false;
    render(null, host);
  });
});
