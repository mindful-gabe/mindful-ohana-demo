/** @vitest-environment happy-dom */
// v1.14.114 (FAMILY_FLAG_CHILD_SCHEDULE): the child screen's schedule card. Weekly classes, next class, the next 4 weeks with a
// studio closure and a paused date; hidden when the flag is off. Mock API; made-up child.
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type ChildSchedule as Sched } from '../../src/family/api';
import { config } from '../../src/family/store';
import { ChildSchedule } from '../../src/family/ChildSchedule';

const sched: Sched = {
  today: '2026-11-25', days: 28,
  weekly: [
    { classId: 'c1', title: 'Samurai Squad', day: 'Tue', time: '4pm' },
    { classId: 'c2', title: 'Mini Ninjas', day: 'Thu', time: '3:10pm', pause: { start: '2026-12-01', end: '2026-12-15' } },
  ],
  upcoming: [
    { date: '2026-11-26', day: 'Thu', today: false, closure: 'Thanksgiving', items: [] },
    { date: '2026-12-01', day: 'Tue', today: false, items: [{ classId: 'c1', title: 'Samurai Squad', time: '4pm', state: 'scheduled' }] },
    { date: '2026-12-03', day: 'Thu', today: false, items: [{ classId: 'c2', title: 'Mini Ninjas', time: '3:10pm', state: 'paused' }] },
  ],
  next: { date: '2026-12-01', classId: 'c1', title: 'Samurai Squad', time: '4pm', state: 'scheduled' },
};
let host: HTMLElement | null = null;
afterEach(async () => { if (host) { await act(async () => render(null, host!)); host.remove(); host = null; } config.value = null; vi.restoreAllMocks(); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('child schedule card', () => {
  it('weekly classes, the pause, the next class, a closure and a paused date', async () => {
    config.value = { flags: { childSchedule: true }, studio: { adminName: 'Renee' } } as never;
    vi.spyOn(api, 'childSchedule').mockResolvedValue(sched);
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(ChildSchedule, { childId: 'recSTU0000000001', firstName: 'Kai' }), host!));
    await flush();
    const t = host.querySelector('[data-testid=child-schedule]')!.textContent!;
    expect(t).toContain("Kai's schedule");
    expect(t).toMatch(/Tuesdays · 4pm\s*Samurai Squad/);
    expect(t).toMatch(/Paused from .*Dec 1.* to .*Dec 15/);
    expect(host.querySelector('[data-testid=child-schedule-next]')!.textContent).toMatch(/Next class: .*4pm · Samurai Squad/);
    expect(t).toMatch(/Studio closed · Thanksgiving/);
    expect(t).toMatch(/3:10pm · Mini Ninjas\s*Paused/);
    expect(t).toMatch(/ask Renee or a coach/);
  });
  it('flag off: nothing, and no request', async () => {
    config.value = { flags: {}, studio: { adminName: 'Renee' } } as never;
    const spy = vi.spyOn(api, 'childSchedule');
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(ChildSchedule, { childId: 'recSTU0000000001', firstName: 'Kai' }), host!));
    expect(host.innerHTML).toBe('');
    expect(spy).not.toHaveBeenCalled();
  });
  it('a failed read says so (never stuck on loading)', async () => {
    config.value = { flags: { childSchedule: true }, studio: { adminName: 'Renee' } } as never;
    vi.spyOn(api, 'childSchedule').mockRejectedValue(new Error('offline'));
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(ChildSchedule, { childId: 'recSTU0000000001', firstName: 'Kai' }), host!));
    await flush();
    expect(host.textContent).toMatch(/didn't load/);
  });
});
