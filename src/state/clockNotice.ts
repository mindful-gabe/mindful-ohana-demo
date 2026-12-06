import { signal } from '@preact/signals';
import type { ClockNotice, Reviewer } from '../api/contract';
import { dateInTz } from '../domain/dates';
export const clockNotice = signal<ClockNotice | null>(null);
/**
 * v1.14.57 (Gabe, 23 Nov 2:51 PM): who the Clock in window is for (their own sign-in session, in memory only). On a shared iPad
 * the sign-in no longer opens Coach Mode, so the window keeps the session it needs to save the chosen time.
 */
export const clockAskPerson = signal<{ coach: Reviewer; token: string } | null>(null);
/**
 * v1.14.65: whose shift the open clock notice shows (and their own proof, when the app has it), so
 * "tap the time to correct it" asks THAT coach and never signs anyone in or turns Coach Mode on.
 */
export const clockNoticeOwner = signal<{ key: string; person: { coach: Reviewer; token: string } | null } | null>(null);

/** v1.14.55: who this iPad last saw clock in or out (names and times only), so the menu can show the state. */
export type ClockState = Record<string, { name: string; since: string }>;
const CLOCK_STATE_KEY = 'mima.clockState';
const loadClockState = (): ClockState => {
  try {
    // Only today's clock-ins: an old one is stale (the shift may have been closed another way).
    const all = JSON.parse(globalThis.localStorage?.getItem(CLOCK_STATE_KEY) ?? '{}') as ClockState;
    const today = dateInTz(Date.now());
    return Object.fromEntries(Object.entries(all).filter(([, v]) => dateInTz(new Date(v.since).getTime()) === today));
  } catch { return {}; }
};
export const clockState = signal<ClockState>(loadClockState());
export function rememberClock(key: string, name: string, since: string | null) {
  const next = { ...clockState.value };
  if (since) next[key] = { name, since }; else delete next[key];
  clockState.value = next;
  try { globalThis.localStorage?.setItem(CLOCK_STATE_KEY, JSON.stringify(next)); } catch { /* private mode: memory only */ }
}

/**
 * Show a clock notice. v1.14.57 (CALAHR on TEST v1.14.56): a sign-in that clocks the coach in (or out) also updates the menu's
 * clock state, so "Clock in ✓ / Gabe clocked in since ..." shows after the sign-in clock-in, not only after a menu clock-in.
 */
const alreadyShown = new Set<string>();
/**
 * v1.14.84 (CALAHR item 6: the Clock in prompt came back on every Coach Mode PIN, even after the star menu): the "Clock in?" ask
 * shows ONCE per coach per day per app session. The lock-screen sign-in ("Who's coaching?") may show it again (signIn); a Coach
 * Mode re-entry does not; the menu's Clock in always does (force). Kept for the tab session.
 */
const ASKED_KEY = 'mima.clockAsked';
const askedToday = (): Record<string, string> => {
  try { return JSON.parse(globalThis.sessionStorage?.getItem(ASKED_KEY) ?? '{}') as Record<string, string>; } catch { return {}; }
};
const hstDay = () => new Date(Date.now() - 10 * 3600_000).toISOString().slice(0, 10);
export function clockAskedToday(who: string): boolean {
  return askedToday()[who] === hstDay();
}
function markAsked(who: string) {
  try { globalThis.sessionStorage?.setItem(ASKED_KEY, JSON.stringify({ ...askedToday(), [who]: hstDay() })); } catch { /* memory only */ }
}
export function showClockNotice(notice?: ClockNotice | null, key?: string, person?: { coach: Reviewer; token: string } | null, opts: { force?: boolean; signIn?: boolean } = {}) {
  if (!notice) return;
  if (notice.kind === 'ask' && !opts.force) {
    const who = key ?? notice.name;
    if (!opts.signIn && clockAskedToday(who)) return;
    markAsked(who);
  }
  if (notice.kind === 'ask') clockAskPerson.value = person ?? clockAskPerson.value;
  // v1.14.59 (CALAHR 1615 #5): "already clocked in since …" shows once per app session per shift (every Coach Mode PIN on the
  // iPad used to bring it back). A menu Clock in still shows it (force). The menu's clock state is updated either way.
  if (notice.kind === 'in' && notice.already && !opts.force) {
    const id = `${key ?? notice.name}:${notice.shift?.inAt ?? ''}`;
    if (alreadyShown.has(id)) { if (key) rememberClock(key, notice.name, notice.shift?.inAt ?? null); return; }
    alreadyShown.add(id);
  }
  clockNotice.value = notice;
  if (notice.kind === 'in' || notice.kind === 'out') clockNoticeOwner.value = key ? { key, person: person && person.coach.key === key ? person : null } : null;
  if (key && (notice.kind === 'in' || notice.kind === 'out')) rememberClock(key, notice.name, notice.kind === 'in' ? (notice.shift?.inAt ?? null) : null);
}
