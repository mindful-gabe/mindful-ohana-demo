/** @vitest-environment happy-dom */
// v1.10.2 (Gabe, 18 Nov 2026): old iPad "Could not load the roster (app error: SyntaxError)", header swipe on an
// iPad finger (touch events), and background prefetch of every student's details.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, BadResponseError, type RosterRow } from '../src/api';
import { readJson } from '../src/api/http/httpAdapter';
import { datePickerOpen, elevation, rosterLoadMessage, RosterApplyError, selectedDate, serverRows, today, activeClassId } from '../src/state/store';
import { Header } from '../src/ui/Header';
import { cachedDetail, detailKey, fetchDetail, prefetchOrder, prefetchStats, PREFETCH, resetDetailPrefetch, runPrefetch } from '../src/state/detailPrefetch';
import { isRetryableLoadError } from '../src/platform/backoff';
import '../src/platform/polyfills';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('old iPad roster SyntaxError', () => {
  it('a 200 answer that is a web page or empty is a clear BadResponseError, not a bare SyntaxError', async () => {
    await expect(readJson(new Response('<html>502 Bad Gateway</html>', { status: 200 }))).rejects.toMatchObject({ name: 'BadResponseError', kind: 'html' });
    await expect(readJson(new Response('', { status: 200 }))).rejects.toMatchObject({ name: 'BadResponseError', kind: 'empty' });
    await expect(readJson(new Response('{"ok":true}', { status: 200 }))).resolves.toEqual({ ok: true });
    const msg = rosterLoadMessage(new BadResponseError(200, 'html'));
    expect(msg).toContain('bad_response 200');
    expect(msg).toContain('web page');
    expect(isRetryableLoadError(new BadResponseError(200, 'html'))).toBe(true);
  });
  it('an app error names the device version (iOS / Safari), never data', () => {
    const e = new SyntaxError('Invalid regular expression: invalid group specifier name');
    const msg = rosterLoadMessage(new RosterApplyError(e));
    expect(msg).toMatch(/^Could not load the roster \(app error: SyntaxError; [A-Za-z0-9 .]+\)\.$/);
  });
  it('polyfills only fill gaps (current APIs untouched)', () => {
    expect([1, 2, 3].at(-1)).toBe(3);
    expect(Object.fromEntries([['a', 1]])).toEqual({ a: 1 });
    expect([[1], [2, [3]]].flat()).toEqual([1, 2, [3]]);
  });
});

describe('header swipe with iPad touch events', () => {
  let host: HTMLElement;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    datePickerOpen.value = false;
    selectedDate.value = today.value;
  });
  afterEach(() => {
    render(null, host);
    host.remove();
  });
  const touch = (el: Element, type: string, x: number, y: number) => {
    const t = { identifier: 7, clientX: x, clientY: y, target: el } as unknown as Touch;
    const ev = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
    Object.defineProperty(ev, 'touches', { value: type === 'touchend' || type === 'touchcancel' ? [] : [t] });
    Object.defineProperty(ev, 'changedTouches', { value: [t] });
    el.dispatchEvent(ev);
    return ev;
  };
  it('a finger swipe left moves to tomorrow, right moves back; the browser default is stopped once horizontal', async () => {
    const start = today.value;
    render(h(Header, {}), host);
    await wait(30);
    const btn = host.querySelector('.dateheader')!;
    touch(btn, 'touchstart', 300, 40);
    touch(btn, 'touchmove', 285, 41);
    const mv = touch(btn, 'touchmove', 200, 43);
    expect(mv.defaultPrevented).toBe(true);
    touch(btn, 'touchend', 200, 43);
    await wait(200);
    expect(selectedDate.value > start).toBe(true);
    const header = host.querySelector('header')!;
    touch(header, 'touchstart', 100, 40);
    touch(header, 'touchmove', 140, 40);
    touch(header, 'touchmove', 220, 40);
    touch(header, 'touchend', 220, 40);
    await wait(200);
    expect(selectedDate.value).toBe(start);
  });
  it('a vertical finger drag and a tap never change the day; the tap still opens the calendar', async () => {
    const start = today.value;
    render(h(Header, {}), host);
    await wait(30);
    const btn = host.querySelector('.dateheader')! as HTMLButtonElement;
    touch(btn, 'touchstart', 300, 40);
    const mv = touch(btn, 'touchmove', 303, 120);
    expect(mv.defaultPrevented).toBe(false);
    touch(btn, 'touchend', 303, 120);
    touch(btn, 'touchstart', 300, 40);
    touch(btn, 'touchend', 301, 41);
    btn.click();
    await wait(200);
    expect(selectedDate.value).toBe(start);
    expect(datePickerOpen.value).toBe(true);
  });
});

describe('background prefetch of student details', () => {
  const row = (id: string, classId: string, studentId: string | null = `stu_${id}`) => ({ id, classId, studentId }) as unknown as RosterRow;
  beforeEach(() => {
    resetDetailPrefetch();
    elevation.value = null;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    serverRows.value = [];
  });
  it('orders the class on screen first, skips rows with no student and duplicates', () => {
    const out = prefetchOrder([row('a', 'c1'), row('b', 'c2'), row('c', 'c2', null), row('b', 'c2')], 'c2');
    expect(out.map((r) => r.id)).toEqual(['b', 'a']);
  });
  it('Student mode: fetches Students\u2019 View data for every row, at most 2 at a time, never Coach data without a session', async () => {
    let running = 0;
    let peak = 0;
    const sf = vi.spyOn(api, 'getStudentFacing').mockImplementation(async (id: string) => {
      running++;
      peak = Math.max(peak, running);
      await wait(5);
      running--;
      return { id } as never;
    });
    const cd = vi.spyOn(api, 'getCoachDetail');
    const rows = Array.from({ length: 5 }, (_, i) => row(`r${i}`, 'c1'));
    serverRows.value = rows;
    activeClassId.value = 'c1';
    await runPrefetch();
    expect(sf).toHaveBeenCalledTimes(5);
    expect(cd).not.toHaveBeenCalled();
    expect(peak).toBeLessThanOrEqual(PREFETCH.concurrency);
    for (const r of rows) expect(cachedDetail('student', detailKey(r.id, r.studentId))).not.toBeNull();
  }, 20_000);
  it('stops at the first 429 (gentle on Airtable) and keeps what it already has', async () => {
    let n = 0;
    vi.spyOn(api, 'getStudentFacing').mockImplementation(async () => {
      n++;
      if (n === 2) throw new ApiError(429, 'too_many_requests', 'slow down');
      return {} as never;
    });
    serverRows.value = Array.from({ length: 6 }, (_, i) => row(`s${i}`, 'c1'));
    await runPrefetch();
    expect(prefetchStats.stoppedBy).toBe('429');
    expect(n).toBeLessThanOrEqual(3);
  }, 20_000);
  it('a tap while the prefetch is fetching the same row shares that one request', async () => {
    let calls = 0;
    const load = async () => {
      calls++;
      await wait(20);
      return { ok: 1 };
    };
    const a = fetchDetail('student', 'x:1', load);
    const b = fetchDetail('student', 'x:1', load);
    await Promise.all([a, b]);
    expect(calls).toBe(1);
    expect(cachedDetail('student', 'x:1')?.data).toEqual({ ok: 1 });
  });
});
