// Staff time clock on the iPad. Local-first: entries
// live in IndexedDB on this iPad and go to the proxy through the same offline
// write queue as attendance (Phase 1: the mock proxy; nothing leaves the iPad).
//
//   clock in / out  → the person can set the time (defaults to now); the real tap
//                     time is kept next to it, and the difference is logged (v1.4)
//   launch / resume → auto clock-out check → login screen if we are in a
//                     pre-class window, someone scheduled is missing, and it
//                     wasn't dismissed (X) during this window
//   visible         → heartbeat: last_seen_at every minute (kept for the admin)
//   timer           → auto clock-out: open 2 h after the last class → closes at
//                     last class end + 15 min, needs_review
import { computed, signal } from '@preact/signals';
import { del, get, set } from 'idb-keyval';
import { api, ApiError, NetworkError, type AuthSession, type CoachSchedule, type TimeEntry } from '../api';
import { gymConfig } from '../config/gymConfig';
import { v15 } from '../config/v15';
import { dateInTz, formatClockTime, toZonedIso } from '../domain/dates';
import {
  clockInScreenShows,
  adminCreateEntry,
  adminEditEntry,
  checkSelfTime,
  clockIn,
  clockOutSelf,
  closeEntry,
  formatDuration,
  gateState,
  lastClassEndMs,
  mergeEntries,
  planAutoClose,
  selfCorrectEntry,
  staffStates,
  TimeEditError,
  timeEntriesToCsv,
  touchLastSeen,
  type StaffMember,
} from '../domain/timeTracking';
import { clock, clockOffsetMinutes, setClockOffsetMinutes } from '../lib/clock';
import { randomId, sha256Hex } from '../lib/sha256';
import { enqueue } from '../sync/syncEngine';
import { elevation, requestPin, showToast } from './store';

const GYM = api.gymId;
/** v1.5.3 attendance-only launch: the time clock is off (no staff bar, no clock-in, no Hours). */
export const TT = v15.attendanceOnly ? { ...gymConfig.timeTracking, enabled: false } : gymConfig.timeTracking;
const KEY = `timeclock:${GYM}:local:v3`;
const KEEP_DAYS = 62;
const KEEP_SCHEDULES = 21;
const MIN = 60_000;

export interface TimeClockLocal {
  version: 3;
  /** Identifies this iPad in time entries (device_id). */
  deviceId: string;
  /** Entries clocked or edited on this iPad (kept ~2 months; the proxy keeps everything). */
  entries: TimeEntry[];
  /** Last moment the app was known to be open and visible. */
  lastSeenAt: number | null;
  /** When an open entry's last_seen_at was last sent to the proxy, by entry_id. */
  lastSeenSent: Record<string, number>;
  /** Login windows dismissed with X: window id → when. */
  dismissed: Record<string, string>;
  /** Salted check of each person's PIN, so clock in / out works when wifi drops. */
  verifiers: Record<string, { salt: string; hash: string }>;
  /** Staff + classes by date (login window, auto clock-out, classes_covered). */
  schedules: Record<string, CoachSchedule>;
}

export const tc = signal<TimeClockLocal | null>(null);
/** Ticks every check interval and on resume / TEST time travel. */
export const nowMs = signal(clock.now());
export const testClockOffset = signal(clockOffsetMinutes());
export const scheduleState = signal<'loading' | 'ready' | 'unavailable'>('loading');

export const tcToday = computed(() => dateInTz(nowMs.value));
export const todaySchedule = computed(() => tc.value?.schedules[tcToday.value] ?? null);
export const staffStatesNow = computed(() => staffStates(todaySchedule.value, tc.value?.entries ?? []));
export const gate = computed(() =>
  gateState(staffStatesNow.value, {
    nowMs: nowMs.value,
    classes: todaySchedule.value?.classes ?? [],
    windowMinutes: TT.loginWindowMinutesBeforeClass,
    dismissedWindowIds: Object.keys(tc.value?.dismissed ?? {}),
  }),
);

/** v1.5.1-dev: a sign-in just happened, so Clock In Suggested is the first screen. */
export const signInGatePending = signal(false);
/** Is the Clock In Suggested screen up? */
export const gateVisible = computed(() => TT.enabled && clockInScreenShows(gate.value, signInGatePending.value));

/** v1.5.1-dev: called on every sign-in / app open, before the roster. */
export function startSignInGate() {
  signInGatePending.value = true;
}

/** Clock-in / clock-out / "fix my times" sheet for one person (time control + their PIN). */
export const staffPin = signal<{ staff: StaffMember; action: 'in' | 'out' | 'fix' } | null>(null);
/** Admin Time entries screen (holds the admin session it was opened with). */
export const timeEntriesSession = signal<AuthSession | null>(null);

function fresh(): TimeClockLocal {
  return { version: 3, deviceId: randomId('ipad-'), entries: [], lastSeenAt: null, lastSeenSent: {}, dismissed: {}, verifiers: {}, schedules: {} };
}

function prune(st: TimeClockLocal): TimeClockLocal {
  const now = clock.now();
  const cutoff = dateInTz(now - KEEP_DAYS * 86_400_000);
  const entries = st.entries.filter((e) => !e.clock_out_at || e.date >= cutoff);
  const needed = new Set(entries.filter((e) => !e.clock_out_at).map((e) => e.date));
  const dates = Object.keys(st.schedules).sort().reverse();
  const schedules: Record<string, CoachSchedule> = {};
  dates.forEach((d, i) => {
    if (i < KEEP_SCHEDULES || needed.has(d)) schedules[d] = st.schedules[d];
  });
  const dismissed = Object.fromEntries(Object.entries(st.dismissed).filter(([id]) => id.slice(0, 10) >= cutoff));
  const open = new Set(entries.filter((e) => !e.clock_out_at).map((e) => e.entry_id));
  const lastSeenSent = Object.fromEntries(Object.entries(st.lastSeenSent).filter(([id]) => open.has(id)));
  return { ...st, entries, schedules, dismissed, lastSeenSent };
}

function save(next: TimeClockLocal) {
  tc.value = next;
  set(KEY, next).catch(() => undefined);
}

function upsertLocal(st: TimeClockLocal, entry: TimeEntry): TimeClockLocal {
  const i = st.entries.findIndex((e) => e.entry_id === entry.entry_id);
  const entries = i >= 0 ? [...st.entries.slice(0, i), entry, ...st.entries.slice(i + 1)] : [...st.entries, entry];
  return { ...st, entries };
}

/**
 * The app is open and visible right now: record last_seen_at (on the iPad, and on each open
 * entry). Open entries go to the proxy every `lastSeenSyncMinutes`, not every minute.
 */
export function markSeen() {
  const st = tc.value;
  if (!st) return;
  const now = clock.now();
  const lastSeenSent = { ...st.lastSeenSent };
  const entries = st.entries.map((e) => {
    if (e.clock_out_at) return e;
    const touched = touchLastSeen(e, now);
    if (now - (lastSeenSent[e.entry_id] ?? 0) >= TT.lastSeenSyncMinutes * MIN) {
      lastSeenSent[e.entry_id] = now;
      void enqueue({ kind: 'timeEntry', entry: touched });
    }
    return touched;
  });
  save({ ...st, entries, lastSeenAt: now, lastSeenSent });
}

/** Close entries still open 2 h after their day's last class. Returns the entries it closed. */
export function runAutoChecks(): TimeEntry[] {
  const st = tc.value;
  nowMs.value = clock.now();
  if (!st) return [];
  const now = nowMs.value;
  const missingSchedule = new Set<string>();
  const plan = planAutoClose({
    entries: st.entries,
    nowMs: now,
    cfg: TT,
    lastClassEndFor: (d) => {
      const sched = st.schedules[d];
      if (!sched) {
        missingSchedule.add(d);
        return undefined;
      }
      return lastClassEndMs(sched);
    },
  });
  // An open entry from a day whose classes we don't know yet: fetch them, then check again.
  for (const d of missingSchedule) void refreshSchedule(d).then((ok) => ok && runAutoChecks());
  if (!plan.length) return [];
  const closed: TimeEntry[] = [];
  const entries = st.entries.map((e) => {
    const p = plan.find((x) => x.entryId === e.entry_id);
    if (!p) return e;
    const c = closeEntry(e, p.atMs, p.method, now, st.schedules[e.date]?.classes ?? [], { minOverlapMinutes: TT.minClassOverlapMinutes });
    closed.push(c);
    return c;
  });
  save({ ...st, entries });
  for (const e of closed) void enqueue({ kind: 'timeEntry', entry: e });
  const who = closed.map((e) => `${labelFor(e.staff_id, e.staff_name)} at ${formatClockTime(Date.parse(e.clock_out_at!))}`).join(', ');
  showToast(`Auto clock-out: ${who}. Flagged for admin review.`, 'warn', 6000);
  return closed;
}

function labelFor(staffId: string, fallback: string): string {
  for (const sched of Object.values(tc.value?.schedules ?? {})) {
    const s = sched.staff.find((x) => x.staffId === staffId);
    if (s) return s.label;
  }
  return fallback;
}

/** Load (and cache) the staff + classes for a date. Resolves true when it got them. */
export async function refreshSchedule(date = dateInTz(clock.now())): Promise<boolean> {
  if (!tc.value) return false;
  const isToday = date === dateInTz(clock.now());
  try {
    const sched = await api.getCoachSchedule(date);
    const cur = tc.value!;
    save(prune({ ...cur, schedules: { ...cur.schedules, [date]: sched } }));
    if (isToday) scheduleState.value = 'ready';
    return true;
  } catch {
    if (isToday) scheduleState.value = tc.value?.schedules[date] ? 'ready' : 'unavailable';
    return false;
  }
}

let started = false;
let ticks = 0;

function onResume() {
  const before = dateInTz(nowMs.value);
  runAutoChecks();
  markSeen();
  if (dateInTz(nowMs.value) !== before || !todaySchedule.value) void refreshSchedule().then(() => runAutoChecks());
  else void refreshSchedule();
}

function tick() {
  const before = tcToday.value;
  runAutoChecks();
  if (typeof document === 'undefined' || document.visibilityState === 'visible') markSeen();
  ticks += 1;
  if (tcToday.value !== before || ticks % 5 === 0) void refreshSchedule().then(() => runAutoChecks());
}

export async function initTimeClock(): Promise<void> {
  if (!TT.enabled || started) return;
  started = true;
  let st: TimeClockLocal | undefined;
  try {
    st = await get<TimeClockLocal>(KEY);
  } catch {
    st = undefined;
  }
  tc.value = st && st.version === 3 ? st : fresh();
  // On launch: close anything still open from a night that is over (also catches an iPad left closed).
  await refreshSchedule();
  runAutoChecks();
  markSeen();
  setInterval(tick, Math.min(TT.heartbeatSeconds, TT.checkEverySeconds) * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') markSeen();
    else onResume();
  });
  window.addEventListener('pagehide', markSeen);
  window.addEventListener('pageshow', (e) => {
    if ((e as PageTransitionEvent).persisted) onResume();
  });
}

// ---------- clock in / out ----------

async function verifyPin(staffId: string, pin: string): Promise<{ ok: boolean; message?: string }> {
  try {
    await api.verifyStaffPin(staffId, pin);
    const salt = randomId('v');
    const st = tc.value!;
    save({ ...st, verifiers: { ...st.verifiers, [staffId]: { salt, hash: sha256Hex(salt + pin) } } });
    return { ok: true };
  } catch (err) {
    if (err instanceof NetworkError) {
      const v = tc.value?.verifiers[staffId];
      if (v && sha256Hex(v.salt + pin) === v.hash) return { ok: true };
      return {
        ok: false,
        message: v ? 'That PIN is not right.' : 'No wifi, and this iPad hasn’t checked this PIN before. Try again when wifi is back.',
      };
    }
    if (err instanceof ApiError) return { ok: false, message: err.message };
    return { ok: false, message: 'Could not check that PIN.' };
  }
}

export function openEntryFor(staffId: string): TimeEntry | undefined {
  return tc.value?.entries.find((e) => e.staff_id === staffId && !e.clock_out_at);
}

const editError = (err: unknown) => ({ ok: false, message: err instanceof TimeEditError ? err.message : 'Could not save that time.' });

/**
 * Clock in. `atMs` is the time the person set on the time control (omit for "now").
 * Trusted, no approval; the real tap time is kept on the entry.
 */
export async function clockInStaff(staff: StaffMember, pin: string, atMs?: number): Promise<{ ok: boolean; message?: string }> {
  try {
    if (atMs != null) checkSelfTime({ kind: 'in', atMs, nowMs: clock.now() });
  } catch (err) {
    return editError(err);
  }
  const v = await verifyPin(staff.staffId, pin);
  if (!v.ok) return v;
  runAutoChecks();
  const st = tc.value!;
  if (openEntryFor(staff.staffId)) return { ok: true };
  const now = clock.now();
  let entry: TimeEntry;
  try {
    entry = clockIn({ entryId: randomId('te_'), gymId: GYM, staff, deviceId: st.deviceId, nowMs: now, atMs, by: staff.label });
  } catch (err) {
    return editError(err);
  }
  save(prune({ ...upsertLocal(st, entry), lastSeenAt: now, lastSeenSent: { ...st.lastSeenSent, [entry.entry_id]: now } }));
  void enqueue({ kind: 'timeEntry', entry });
  const at = Date.parse(entry.clock_in_at);
  showToast(
    entry.edit_history.length
      ? `${staff.label} clocked in for ${formatClockTime(at)} (tapped ${formatClockTime(now)}).`
      : `${staff.label} clocked in at ${formatClockTime(now)}.`,
  );
  return { ok: true };
}

export async function clockOutStaff(staff: StaffMember, pin: string, atMs?: number): Promise<{ ok: boolean; message?: string }> {
  const before = openEntryFor(staff.staffId);
  try {
    if (atMs != null && before) checkSelfTime({ kind: 'out', atMs, nowMs: clock.now(), clockInMs: Date.parse(before.clock_in_at) });
  } catch (err) {
    return editError(err);
  }
  const v = await verifyPin(staff.staffId, pin);
  if (!v.ok) return v;
  runAutoChecks();
  const st = tc.value!;
  const open = openEntryFor(staff.staffId);
  if (!open) return { ok: true };
  const now = clock.now();
  let closed: TimeEntry;
  try {
    closed = clockOutSelf(touchLastSeen(open, now), { nowMs: now, atMs, by: staff.label }, st.schedules[open.date]?.classes ?? [], {
      minOverlapMinutes: TT.minClassOverlapMinutes,
    });
  } catch (err) {
    return editError(err);
  }
  save({ ...upsertLocal(st, closed), lastSeenAt: now });
  void enqueue({ kind: 'timeEntry', entry: closed });
  const at = Date.parse(closed.clock_out_at!);
  const adjusted = closed.clock_out_at !== closed.clock_out_tapped_at;
  showToast(
    `${staff.label} clocked out ${adjusted ? `for ${formatClockTime(at)} (tapped ${formatClockTime(now)})` : `at ${formatClockTime(now)}`} · ${formatDuration(closed.duration_minutes)}.`,
  );
  return { ok: true };
}

/** A person's own entries today, oldest first (what they may correct with their PIN). */
export function ownEntriesToday(staffId: string): TimeEntry[] {
  const today = dateInTz(clock.now());
  return (tc.value?.entries ?? [])
    .filter((e) => e.staff_id === staffId && e.date === today)
    .sort((a, b) => Date.parse(a.clock_in_at) - Date.parse(b.clock_in_at));
}

/**
 * "Fix my times": a person corrects their own open or same-day entry with their personal
 * PIN (v1.4). Trusted, no approval; the change is logged in the entry's edit history.
 */
export async function correctOwnEntry(
  staff: StaffMember,
  pin: string,
  entryId: string,
  edit: { clockInMs: number; clockOutMs: number | null },
): Promise<{ ok: boolean; message?: string }> {
  const find = () => tc.value?.entries.find((e) => e.entry_id === entryId && e.staff_id === staff.staffId);
  const fix = (e: TimeEntry) => selfCorrectEntry(e, { ...edit, by: staff.label }, clock.now(), tc.value?.schedules[e.date]?.classes ?? null, TT);
  const first = find();
  if (!first) return { ok: false, message: 'That entry isn’t on this iPad. Ask an admin.' };
  try {
    fix(first); // check the times before asking the proxy about the PIN
  } catch (err) {
    return editError(err);
  }
  const v = await verifyPin(staff.staffId, pin);
  if (!v.ok) return v;
  runAutoChecks();
  const cur = find();
  if (!cur) return { ok: false, message: 'That entry isn’t on this iPad. Ask an admin.' };
  let updated: TimeEntry;
  try {
    updated = fix(cur);
  } catch (err) {
    return editError(err);
  }
  if (updated === cur) {
    showToast('No change to save.', 'info');
    return { ok: true };
  }
  save(upsertLocal(tc.value!, updated));
  void enqueue({ kind: 'timeEntry', entry: updated });
  showToast(
    `${staff.label}’s times corrected: ${formatClockTime(Date.parse(updated.clock_in_at))}–${updated.clock_out_at ? formatClockTime(Date.parse(updated.clock_out_at)) : 'still in'}.`,
  );
  return { ok: true };
}

/** X on the login screen: hide it for the rest of this pre-class window (staff icons still show who is missing). */
export function dismissGate() {
  signInGatePending.value = false; // -> Student check-in (already the roster mode after sign-in)
  const st = tc.value;
  const w = gate.value.window;
  if (!st || !w) return;
  save({ ...st, dismissed: { ...st.dismissed, [w.id]: toZonedIso(clock.now()) } });
}

// ---------- admin: Time entries ----------

export async function openTimeEntries(): Promise<void> {
  const s = await requestPin('admin', 'Time entries need the Admin PIN.');
  if (!s || s.role !== 'admin') return;
  timeEntriesSession.value = s;
}

export function closeTimeEntries() {
  timeEntriesSession.value = null;
  if (elevation.value?.role === 'admin') elevation.value = null;
}

/** Every entry the proxy has, merged with this iPad's (newer edit wins). Offline: this iPad's only. */
export async function loadAllEntries(adminToken: string): Promise<{ entries: TimeEntry[]; offline: boolean }> {
  const local = tc.value?.entries ?? [];
  try {
    const remote = await api.listTimeEntries(adminToken);
    return { entries: mergeEntries(remote, local), offline: false };
  } catch (err) {
    if (err instanceof NetworkError) return { entries: mergeEntries([], local), offline: true };
    throw err;
  }
}

/** Admin edit with a required reason. Throws TimeEditError for a missing reason or bad times. */
export async function saveAdminEdit(entry: TimeEntry, edit: { clockInMs: number; clockOutMs: number | null; reason: string }): Promise<TimeEntry> {
  let st = tc.value!;
  let sched: CoachSchedule | null = st.schedules[entry.date] ?? null;
  if (!sched) {
    try {
      sched = await api.getCoachSchedule(entry.date);
      st = tc.value!;
      st = { ...st, schedules: { ...st.schedules, [entry.date]: sched } };
    } catch {
      sched = null;
    }
  }
  const updated = adminEditEntry(entry, { ...edit, editor: 'Admin' }, clock.now(), sched?.classes ?? null, TT);
  save(prune(upsertLocal(st, updated)));
  void enqueue({ kind: 'timeEntry', entry: updated });
  return updated;
}

async function scheduleFor(date: string): Promise<CoachSchedule | null> {
  const cached = tc.value?.schedules[date];
  if (cached) return cached;
  try {
    const sched = await api.getCoachSchedule(date);
    const st = tc.value!;
    save({ ...st, schedules: { ...st.schedules, [date]: sched } });
    return sched;
  } catch {
    return null;
  }
}

/** Admin adds an entry for someone who forgot to clock in (reason required). */
export async function addMissingEntry(args: { staff: StaffMember; clockInMs: number; clockOutMs: number; reason: string }): Promise<TimeEntry> {
  const date = dateInTz(args.clockInMs);
  const sched = await scheduleFor(date);
  const st = tc.value!;
  const entry = adminCreateEntry(
    {
      entryId: randomId('te_'),
      gymId: GYM,
      staff: args.staff,
      clockInMs: args.clockInMs,
      clockOutMs: args.clockOutMs,
      reason: args.reason,
      editor: 'Admin',
      deviceId: st.deviceId,
      nowMs: clock.now(),
      classes: sched?.classes ?? null,
    },
    TT,
  );
  save(prune(upsertLocal(tc.value!, entry)));
  void enqueue({ kind: 'timeEntry', entry });
  return entry;
}

/** After an admin changes someone's PIN, forget this iPad's offline check for the old one. */
export function forgetVerifier(staffId: string) {
  const st = tc.value;
  if (!st || !st.verifiers[staffId]) return;
  const verifiers = { ...st.verifiers };
  delete verifiers[staffId];
  save({ ...st, verifiers });
}

/** Local CSV file (Phase 1: a download on this iPad; nothing is sent anywhere). */
export function downloadCsv(entries: TimeEntry[], filename = `mima-time-entries-${tcToday.value}.csv`) {
  const blob = new Blob([timeEntriesToCsv(entries, TT.csvBooleans)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------- TEST tools ----------

function applyOffset(min: number) {
  setClockOffsetMinutes(min);
  testClockOffset.value = clockOffsetMinutes();
}

/** Move the TEST clock (the app counts as open the whole time). */
export function timeTravel(minutes: number) {
  applyOffset(clockOffsetMinutes() + minutes);
  markSeen();
  runAutoChecks();
  void refreshSchedule().then(() => runAutoChecks());
}

/** Set the TEST clock so "now" is `minutesBefore` minutes before today's first class. */
export function goBeforeFirstClass(minutesBefore = 60) {
  const first = todaySchedule.value?.classes[0];
  if (!first) return showToast('No classes today.', 'warn');
  const target = Date.parse(first.startAt) - minutesBefore * MIN;
  timeTravel(Math.round((target - clock.now()) / MIN));
}

/** Jump just past the auto clock-out (last class end + 2 h). */
export function jumpPastAutoClockOut() {
  const end = lastClassEndMs(todaySchedule.value);
  if (end == null) return showToast('No classes today, so there is no auto clock-out time.', 'warn');
  const target = end + TT.autoClockOutAfterLastClassMinutes * MIN + MIN;
  const delta = Math.ceil((target - clock.now()) / MIN);
  if (delta <= 0) return showToast('It is already past the auto clock-out time.', 'info');
  timeTravel(delta);
}

export function backToRealTime() {
  applyOffset(0);
  nowMs.value = clock.now();
  markSeen();
  void refreshSchedule();
}

/** Test tools → Reset: forget this iPad's clock (entries, dismissals, verifiers, schedules). */
export async function resetTimeClock() {
  await del(KEY).catch(() => undefined);
  tc.value = null;
}
