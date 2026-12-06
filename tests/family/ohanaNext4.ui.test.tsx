/** @vitest-environment happy-dom */
// ohana-next4 UI tests: loading, empty, and error+retry states across BillingCard,
// AttendanceHistoryCard (plus class filter), and MessagesScreen (clear thread view + refresh).
// Synthetic data only; mocked API.
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, type ChildAttendanceHistory, type FamilyBilling, type FamilyMessage } from '../../src/family/api';
import { config } from '../../src/family/store';
import { BillingCard } from '../../src/family/BillingCard';
import { AttendanceHistoryCard } from '../../src/family/AttendanceHistoryCard';
import { MessagesScreen } from '../../src/family/Messages';

let host: HTMLElement | null = null;
afterEach(async () => {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
    host = null;
  }
  config.value = null;
  vi.restoreAllMocks();
});
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('ohana-next4: BillingCard loading, error+retry, non-payer empty, and read-only loaded states', () => {
  it('shows loading, recovers from error via Try again, and displays distinct status pills with zero action buttons once loaded', async () => {
    config.value = { flags: { showBilling: true }, studio: { adminName: 'Renee' } } as never;
    let rejectFirst!: (e: unknown) => void;
    const first = new Promise<FamilyBilling>((_res, rej) => { rejectFirst = rej; });
    const loaded: FamilyBilling = {
      available: true,
      memberships: [
        { kids: ['Kai'], classes: ['Tue 4pm Samurai Squad'], plan: '1x/week', status: 'Active', monthlyCents: 14200, discounts: [], scholarshipPercent: null, startDate: '2025-09-02', endDate: null, nextCharge: { date: '2026-12-02', cents: 14200 }, lastPaid: '2026-11-02', paidVia: 'Spark' },
        { kids: ['Kai'], classes: [], plan: '1x/week', status: 'Cancelled', monthlyCents: 12000, discounts: [], scholarshipPercent: null, startDate: '2024-01-01', endDate: '2025-08-31', nextCharge: null, lastPaid: null, paidVia: 'Spark' },
      ],
    };
    const spy = vi.spyOn(api, 'billing').mockReturnValueOnce(first).mockResolvedValueOnce(loaded);

    host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => render(h(BillingCard, {}), host!));
    expect(host.querySelector('[data-testid=billing-loading]')?.textContent).toMatch(/Loading your membership summary/);

    await act(async () => { rejectFirst(new ApiError(503, 'billing_unavailable', "Couldn't load your billing summary right now.")); });
    await flush();
    expect(host.querySelector('[data-testid=billing-error]')?.textContent).toMatch(/Couldn't load your billing summary/);

    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid=billing-retry]')!.click(); });
    await flush();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(host.querySelectorAll('[data-testid=billing-membership]')).toHaveLength(2);
    const pills = [...host.querySelectorAll('.f-bill__top .f-pill')].map((p) => p.className);
    expect(pills[0]).toContain('f-pill--green');
    expect(pills[1]).not.toContain('f-pill--amber');
    expect(pills[1]).not.toContain('f-pill--green');
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });

  it('shows calm non-payer empty state with no rates or charges', async () => {
    config.value = { flags: { showBilling: true }, studio: { adminName: 'Renee' } } as never;
    vi.spyOn(api, 'billing').mockResolvedValue({ available: true, memberships: [] });
    host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => render(h(BillingCard, {}), host!));
    await flush();
    expect(host.querySelector('[data-testid=billing-empty]')?.textContent).toMatch(/No membership is billed to you/);
    expect(host.querySelectorAll('[data-testid=billing-membership]')).toHaveLength(0);
    expect(host.textContent).not.toMatch(/\$|Monthly|Next charge/);
  });
});

describe('ohana-next4: AttendanceHistoryCard states and multi-class filtering', () => {
  it('handles loading, error+retry, live empty, and coming-soon states cleanly', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);

    await act(async () => render(h(AttendanceHistoryCard, { childId: 's1', history: null, loading: true, showEmpty: true }), host!));
    expect(host.querySelector('[data-testid=attendance-loading]')?.textContent).toMatch(/Loading attendance history/);

    const retry = vi.fn();
    await act(async () => render(h(AttendanceHistoryCard, { childId: 's1', history: null, error: 'Connection lost.', onRetry: retry, showEmpty: true }), host!));
    expect(host.querySelector('[data-testid=attendance-error]')?.textContent).toMatch(/Connection lost/);
    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid=attendance-retry]')!.click(); });
    expect(retry).toHaveBeenCalledTimes(1);

    const empty: ChildAttendanceHistory = { scopes: [], records: [], truncated: false, fullFrom: null };
    await act(async () => render(h(AttendanceHistoryCard, { childId: 's1', history: empty, firstName: 'Mia', historyLive: true, showEmpty: true }), host!));
    expect(host.querySelector('[data-testid=attendance-empty]')?.textContent).toMatch(/No classes recorded yet.*Mia/);

    config.value = { flags: { familyHome: false } } as never;
    await act(async () => render(h(AttendanceHistoryCard, { childId: 's1', history: empty, firstName: 'Mia', historyLive: false, classes60: 4, showEmpty: true }), host!));
    expect(host.querySelector('[data-testid=attendance-empty]')?.textContent).toMatch(/coming soon.*4 classes/);
  });

  it('filters records by class when a child attends multiple classes', async () => {
    const multi: ChildAttendanceHistory = {
      scopes: [
        { key: 'all', label: 'All classes', kind: 'all', rate: { percent: 80, attended: 4, possible: 5, makeups: 0, since: null } },
        { key: 'c1', label: 'Tue 4pm Samurai Squad', kind: 'class', rate: { percent: 100, attended: 2, possible: 2, makeups: 0, since: null } },
        { key: 'c2', label: 'Thu 4pm Samurai Squad', kind: 'class', rate: { percent: 50, attended: 1, possible: 2, makeups: 0, since: null } },
      ],
      records: [
        { id: 'r1', date: '2026-11-24', classId: 'c1', className: 'Tue 4pm Samurai Squad', scope: 'c1', status: 'present', tag: null },
        { id: 'r2', date: '2026-11-26', classId: 'c2', className: 'Thu 4pm Samurai Squad', scope: 'c2', status: 'absent', tag: null },
        { id: 'r3', date: '2026-11-17', classId: 'c1', className: 'Tue 4pm Samurai Squad', scope: 'c1', status: 'present', tag: null },
      ],
      truncated: false,
      fullFrom: null,
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => render(h(AttendanceHistoryCard, { childId: 's2', history: multi }), host!));
    expect(host.querySelectorAll('.f-enr')).toHaveLength(3);

    const chips = [...host.querySelectorAll<HTMLButtonElement>('[data-testid=attendance-filters] button')];
    expect(chips.map((c) => c.textContent)).toEqual(['All classes', 'Tue 4pm Samurai Squad', 'Thu 4pm Samurai Squad']);

    await act(async () => { chips[2].click(); });
    expect(host.querySelectorAll('.f-enr')).toHaveLength(1);
    expect(host.querySelector('.f-enr')!.textContent).toContain('Thu 4pm Samurai Squad');

    await act(async () => { chips[0].click(); });
    expect(host.querySelectorAll('.f-enr')).toHaveLength(3);
  });
});

describe('ohana-next4: MessagesScreen clear thread view, states, refresh, and flag guard', () => {
  it('renders nothing and makes zero API calls when FAMILY_FLAG_MESSAGES is off', async () => {
    config.value = { flags: { messages: false }, studio: { adminName: 'Renee', name: 'Mindful Martial Arts' } } as never;
    const spy = vi.spyOn(api, 'messages');
    host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => render(h(MessagesScreen, {}), host!));
    await flush();
    expect(host.innerHTML).toBe('');
    expect(spy).not.toHaveBeenCalled();
  });

  it('handles loading, error+retry, empty, clear day-grouped thread view, coach attribution, and refresh', async () => {
    config.value = { flags: { messages: true }, studio: { adminName: 'Renee', name: 'Mindful Martial Arts' } } as never;
    let rejectFirst!: (e: unknown) => void;
    const first = new Promise<{ messages: FamilyMessage[] }>((_res, rej) => { rejectFirst = rej; });
    const initialThread: FamilyMessage[] = [
      {
        id: 'frq_11111111111111111111',
        at: '2026-11-24T20:00:00Z',
        text: 'Is there class on Thanksgiving?',
        topic: 'general',
        status: 'done',
        reply: { text: 'Closed on Thanksgiving. See you Friday!', at: '2026-11-24T22:00:00Z', reviewedBy: 'Gabe' },
      },
      {
        id: 'frq_22222222222222222222',
        at: '2026-11-26T20:00:00Z',
        text: 'Can Kai attend Thursday instead?',
        topic: 'general',
        status: 'new',
        reply: null,
      },
    ];
    const refreshedThread: FamilyMessage[] = [
      initialThread[0],
      {
        ...initialThread[1],
        status: 'done',
        reply: { text: 'Yes, Thursday at 4pm has a spot!', at: '2026-11-26T21:30:00Z', reviewedBy: 'Milo' },
      },
    ];
    const spy = vi
      .spyOn(api, 'messages')
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce({ messages: [] })
      .mockResolvedValueOnce({ messages: initialThread })
      .mockResolvedValueOnce({ messages: refreshedThread });

    host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => render(h(MessagesScreen, {}), host!));
    expect(host.querySelector('[data-testid=messages-loading]')?.textContent).toMatch(/Loading messages/);

    await act(async () => { rejectFirst(new ApiError(500, 'err', 'Temporary server issue.')); });
    await flush();
    expect(host.querySelector('[data-testid=messages-error]')?.textContent).toMatch(/Temporary server issue/);

    // Retry -> empty state
    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid=messages-retry]')!.click(); });
    await flush();
    expect(host.querySelector('[data-testid=messages-empty]')?.textContent).toMatch(/No messages yet.*Renee/);

    // Refresh -> day-grouped thread with 1 answered (Coach Gabe) + 1 waiting
    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid=messages-refresh]')!.click(); });
    await flush();
    expect(host.querySelectorAll('[data-testid=messages-day-group]')).toHaveLength(2);
    expect(host.querySelector('[data-testid=messages-thread]')!.textContent).toMatch(/2 messages · 1 waiting for a reply/);
    expect(host.querySelector('[data-testid=message-reply]')!.textContent).toMatch(/Mindful Martial Arts · Coach Gabe/);
    expect(host.querySelectorAll('[data-testid=message-waiting]')).toHaveLength(1);

    // Refresh -> studio reply arrives, all answered
    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid=messages-refresh]')!.click(); });
    await flush();
    expect(spy).toHaveBeenCalledTimes(4);
    expect(host.querySelector('[data-testid=messages-thread]')!.textContent).toMatch(/All messages answered/);
    expect(host.querySelectorAll('[data-testid=message-reply]')).toHaveLength(2);

    // Compose hints: 1 character shows min-length hint, 850 chars shows remaining counter
    const box = host.querySelector('textarea')!;
    await act(async () => { box.value = 'a'; box.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(host.textContent).toMatch(/Write at least 2 characters/);
    await act(async () => { box.value = 'x'.repeat(850); box.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(host.querySelector('[data-testid=message-char-count]')?.textContent).toMatch(/150 characters left/);
  });
});
