/** @vitest-environment happy-dom */
// v1.14.103 (CALAHR on TEST 1.14.95, item 16): Escape closes Student details (only when it is the top dialog), and a reload keeps
// Coach Mode within its own session: same end time (never longer), this tab only, and never after Coach Mode was left. Made-up
// sessions; no network.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useRef } from 'preact/hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { useEscapeCloses } from '../src/ui/AttendanceViews';
import { route } from '../src/state/store';
import * as store from '../src/state/store';
import * as rm from '../src/state/rosterMode';
import * as cr from '../src/state/coachResume';

let host: HTMLElement | null = null;
afterEach(async () => {
  if (host) { await act(async () => render(null, host!)); host.remove(); host = null; }
  document.body.innerHTML = '';
  sessionStorage.clear();
  rm.clearCoachModeQuietly();
  store.elevation.value = null;
});

function Details({ over }: { over?: boolean }): preact.VNode {
  const ref = useRef<HTMLDivElement>(null);
  useEscapeCloses(ref);
  return h('div', null, h('div', { ref, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Student details' }),
    over ? h('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Are you sure?' }) : null);
}
const esc = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));

describe('item 16: Escape closes Student details', () => {
  it('Escape goes back to the roster', async () => {
    route.value = { name: 'student', rowId: 'recDemoCECyvsZdPY' };
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(Details as preact.FunctionComponent<{ over?: boolean }>, {}), host!));
    await act(async () => { esc(); });
    expect(route.value.name).toBe('roster');
  });
  it('a dialog opened over it (a confirm, the star menu, a PIN pad) closes first: Student details stays', async () => {
    route.value = { name: 'student', rowId: 'recDemoCECyvsZdPY' };
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(Details as preact.FunctionComponent<{ over?: boolean }>, { over: true }), host!));
    await act(async () => { esc(); });
    expect(route.value.name).toBe('student');
  });
});

describe('item 16: a reload keeps Coach Mode within its own session', () => {
  const sign = () => {
    const now = Date.now();
    store.deviceSession.value = { token: 'dev1', role: 'device', gymId: 'mima', expiresAt: now + 3600_000 } as never;
    store.elevation.value = { token: 'coach1', role: 'coach', gymId: 'mima', expiresAt: now + 3600_000 } as never;
    rm.startCoachSession();
    return now;
  };
  const reload = () => { rm.clearCoachModeQuietly(); store.elevation.value = null; };
  it('the coach\'s own reload (pagehide) keeps Coach Mode, with the SAME end time (not a fresh session)', () => {
    cr.installCoachResume();
    const now = sign();
    const until = rm.coachSessionUntil.peek();
    window.dispatchEvent(new Event('pagehide'));
    // the page reloads: memory is gone (the copy in sessionStorage stays)
    const saved = sessionStorage.getItem('mima:coach-resume');
    reload();
    sessionStorage.setItem('mima:coach-resume', saved!);
    expect(cr.restoreCoachResume(now + 60_000)).toBe(true);
    expect(rm.coachModeOn.value).toBe(true);
    expect(rm.coachSessionUntil.peek()).toBe(until);
  });
  it('more than the session\'s remaining time later: Student Mode', () => {
    const now = sign();
    expect(cr.saveCoachResume(now)).toBe(true);
    const until = rm.coachSessionUntil.peek();
    reload();
    expect(cr.restoreCoachResume(until + 1)).toBe(false);
    expect(rm.coachModeOn.value).toBe(false);
  });
  it('the coach left Coach Mode after the copy was made: a reload does NOT bring it back', () => {
    cr.installCoachResume();
    sign();
    window.dispatchEvent(new Event('pagehide')); // e.g. the iPad switched apps; the page kept running
    expect(sessionStorage.getItem('mima:coach-resume')).not.toBeNull();
    rm.clearCoachModeQuietly(); // the coach taps "tap to exit"
    expect(sessionStorage.getItem('mima:coach-resume')).toBeNull();
    store.elevation.value = null;
    expect(cr.restoreCoachResume()).toBe(false);
  });
  it('the page came back without reloading (pageshow from the back-forward cache): the copy is dropped', () => {
    cr.installCoachResume();
    sign();
    window.dispatchEvent(new Event('pagehide'));
    const ev = new Event('pageshow') as Event & { persisted?: boolean };
    Object.defineProperty(ev, 'persisted', { value: true });
    window.dispatchEvent(ev);
    expect(sessionStorage.getItem('mima:coach-resume')).toBeNull();
  });
});
