import { clockV2On } from '../state/payrollClock';
// Staff time tracking UI: the staff icons at the top of the
// attendance table, the full-screen "Coach login suggested" screen (only in the
// 2 hours before a class, with an X and a Continue without clocking in button), the
// clock-in/out PIN pad, and the Admin-PIN Time entries screen (filter, edit with reason, local CSV export).
import { ArrowRightIcon } from './icons';
import { Fragment } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { TimeEntry } from '../api';
import { addDays, formatClockTime, formatHhmm, formatShortDay, zonedTimeToMs } from '../domain/dates';
import { describeHistoryItem, formatDuration, TimeEditError, type StaffMember, type StaffState } from '../domain/timeTracking';
import { clock } from '../lib/clock';
import { introPlayed, testToolsOpen } from '../state/store';
import {
  addMissingEntry,
  clockInStaff,
  clockOutStaff,
  correctOwnEntry,
  nowMs,
  ownEntriesToday,
  closeTimeEntries,
  dismissGate,
  downloadCsv,
  gate,
  loadAllEntries,
  openTimeEntries,
  saveAdminEdit,
  scheduleState,
  staffPin,
  staffStatesNow,
  tcToday,
  testClockOffset,
  timeEntriesSession,
  todaySchedule,
  TT,
  gateVisible,
} from '../state/timeClock';
import { PinPad } from './PinPad';
import { InboxBell } from './Inbox';
import { LogoMark, BrandWordmark } from './BrandMark';
import { studio } from '../config/studio';

const roleClass = (s: StaffMember) => s.role.toLowerCase().replace(/\s+/g, '_');

function Avatar({ staff, size }: { staff: StaffMember; size: number }) {
  const initials = staff.name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return staff.photoUrl ? (
    <img class="cc-avatar" src={staff.photoUrl} alt="" style={{ width: `${size}px`, height: `${size}px` }} draggable={false} />
  ) : (
    <span class="cc-avatar cc-avatar--initials" style={{ width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.36}px` }}>
      {initials}
    </span>
  );
}

function ClockIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

type IconLook = 'in' | 'missing' | 'out' | 'auto' | 'off';

function iconLook(s: StaffState): IconLook {
  if (s.status === 'in') return 'in';
  if (s.status === 'out') return 'out';
  if (s.status === 'auto_out') return 'auto';
  return s.staff.scheduled ? 'missing' : 'off';
}

function iconLine(s: StaffState): string {
  switch (iconLook(s)) {
    case 'in':
      return `In · ${formatClockTime(Date.parse(s.entry!.clock_in_at))}`;
    case 'out':
      return `Out · ${formatClockTime(Date.parse(s.entry!.clock_out_at!))}`;
    case 'auto':
      return `Auto out · ${formatClockTime(Date.parse(s.entry!.clock_out_at!))}`;
    case 'missing':
      return 'Not clocked in';
    default:
      return 'Off today';
  }
}

/**
 * Staff icons at the top of the attendance table: one per person in
 * timeClockStaff. Green with the time when clocked in; grey/red outline when not, pulsing
 * near class time. Tap to clock in or out (name + PIN).
 */
export function StaffBar() {
  if (clockV2On()) return null;
  if (!TT.enabled) return null;
  const states = staffStatesNow.value;
  const g = gate.value;
  const offset = testClockOffset.value;
  if (!states.length) {
    return (
      <div class="staffbar">
        <span class="staffbar__muted">{scheduleState.value === 'unavailable' ? 'Time clock: staff list unavailable offline' : 'Time clock…'}</span>
        {!clockV2On() && <InboxBell />}
      </div>
    );
  }
  return (
    <div class="staffbar" role="group" aria-label="Staff time clock">
      {offset !== 0 && (
        <span class="staffbar__testclock" title="Test tools moved the clock">
          TEST clock {formatClockTime(clock.now())}
        </span>
      )}
      {states.map((s) => {
        const look = iconLook(s);
        const pulse = look === 'missing' && g.nearClassTime;
        return (
          <button
            key={s.staff.staffId}
            class={`staffchip staffchip--${look} ${pulse ? 'staffchip--pulse' : ''}`}
            onClick={() => (staffPin.value = { staff: s.staff, action: s.status === 'in' ? 'out' : 'in' })}
            aria-label={`${s.staff.label}: ${iconLine(s)}. Tap to clock ${s.status === 'in' ? 'out' : 'in'}.`}
          >
            <span class="staffchip__avatar">
              <Avatar staff={s.staff} size={26} />
              <i class="staffchip__dot" aria-hidden="true">
                {look === 'in' ? '✓' : ''}
              </i>
            </span>
            <span class="staffchip__text">
              <b>{s.staff.label}</b>
              <small>{iconLine(s)}</small>
            </span>
          </button>
        );
      })}
      {!clockV2On() && <InboxBell />}
      <button class="staffbar__hours" onClick={() => void openTimeEntries()} title="Time entries (Admin PIN)">
        <ClockIcon /> Hours
      </button>
    </div>
  );
}

/**
 * Full-screen, high-contrast login screen: only on class days,
 * only in the 2 hours before a class starts, and only until everyone on today's classes is in.
 * Labelled "Coach login suggested" (not required). X and "Continue without clocking in"
 * both dismiss it for the rest of that pre-class window.
 */
export function CoachGate() {
  if (clockV2On() || !gateVisible.value) return null;
  const states = staffStatesNow.value.filter((s) => s.staff.scheduled);
  const enter = introPlayed.value ? 'gate--enter' : 'gate--enter';
  return (
    <div class={`gate ${enter}`} role="alertdialog" aria-modal="true" aria-labelledby="gate-title">
      <button class="gate__close" onClick={dismissGate} aria-label="Close without clocking in" title="Close without clocking in">
        <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
      <div class="gate__brand">
        <LogoMark className="gate__logo" title={studio.name} />
        <BrandWordmark compact />
      </div>
      <h1 class="gate__title" id="gate-title">Coach Clock In Suggested</h1>
      <div class="gate__coaches">
        {states.map((s, i) => {
          const isIn = s.status === 'in';
          return (
            <button
              key={s.staff.staffId}
              class={`gate-coach ${isIn ? 'gate-coach--in' : 'gate-coach--out'}`}
              style={{ '--gate-stagger': `${0.08 * i}s` } as never}
              onClick={() => (staffPin.value = { staff: s.staff, action: isIn ? 'out' : 'in' })}
            >
              <Avatar staff={s.staff} size={104} />
              <span class="gate-coach__name">{s.staff.label}</span>
              <span class="gate-coach__full">{s.staff.name}</span>
              <span class={`gate-coach__role gate-coach__role--${roleClass(s.staff)}`}>{s.staff.role}</span>
              <span class="gate-coach__status">
                {isIn ? `✓ Clocked in ${formatClockTime(Date.parse(s.entry!.clock_in_at))}` : 'Tap to clock in'}
              </span>
            </button>
          );
        })}
      </div>
      <button type="button" class="gate__skip btn-brand" onClick={dismissGate}>
        Continue without clocking in <ArrowRightIcon size={20} />
      </button>
      <button class="gate__test testmode" onClick={() => (testToolsOpen.value = true)}>
        TEST MODE — mock time clock on this iPad, nothing is sent · tap for test tools
      </button>
    </div>
  );
}

const MIN_MS = 60_000;
const floorMin = (t: number) => Math.floor(t / MIN_MS) * MIN_MS;

/**
 * Time control on the clock-in / clock-out sheet. It shows NOW until
 * the person changes it: "arrived 2:15, tapped at 2:45, sets 2:15". `value` null = now.
 * It can't go into the future, past midnight, or (for clock-out) before the clock-in.
 */
function TimeSetter({
  kind,
  value,
  onChange,
  afterMs,
}: {
  kind: 'in' | 'out';
  value: number | null;
  onChange: (ms: number | null) => void;
  /** Clock-out only: the clock-in time it must come after. */
  afterMs?: number;
}) {
  nowMs.value; // re-render each minute so "now" stays now
  const now = clock.now();
  const [note, setNote] = useState<string | null>(null);
  const today = tcToday.value;
  const dayStart = zonedTimeToMs(today, '00:00');
  const lowest = afterMs != null ? Math.max(dayStart, floorMin(afterMs) + MIN_MS) : dayStart;
  const shown = value ?? now;
  /** Apply the limits and return what the control now holds (null = now). */
  const set = (ms: number): number | null => {
    let next: number | null = ms;
    let why: string | null = null;
    if (ms >= floorMin(now)) {
      // Now or later = now (no future times).
      if (ms >= floorMin(now) + MIN_MS) why = 'That time is in the future, so it is set to now.';
      next = null;
    } else if (ms < lowest) {
      why = afterMs != null && lowest > dayStart ? `Clock-out has to be after your ${formatClockTime(afterMs)} clock-in.` : 'Only today’s times can be set here. Ask an admin to fix other days.';
      next = lowest >= floorMin(now) ? null : lowest;
    }
    setNote(why);
    onChange(next);
    return next;
  };
  const step = (minutes: number) => set(floorMin(shown) + minutes * MIN_MS);
  const diff = value == null ? 0 : Math.round((floorMin(now) - value) / MIN_MS);
  const word = kind === 'in' ? 'Clock-in' : 'Clock-out';
  return (
    <div class={`timeset ${value != null ? 'timeset--adjusted' : ''}`}>
      <label class="timeset__label" for="timeset-input">
        {word} time
      </label>
      <div class="timeset__row">
        <button class="timeset__step" onClick={() => step(-15)} aria-label="15 minutes earlier">
          −15
        </button>
        <button class="timeset__step" onClick={() => step(-5)} aria-label="5 minutes earlier">
          −5
        </button>
        <input
          id="timeset-input"
          class="timeset__input"
          type="time"
          value={formatHhmm(shown)}
          max={formatHhmm(now)}
          onChange={(e) => {
            const el = e.currentTarget as HTMLInputElement;
            const next = /^\d{2}:\d{2}$/.test(el.value) ? set(zonedTimeToMs(today, el.value)) : value;
            el.value = formatHhmm(next ?? now); // show what was kept, even when the limits changed it
            el.blur(); // dismiss the iOS time picker so the PIN pad and Clock in stay reachable
          }}
        />
        <button class="timeset__step" onClick={() => step(5)} disabled={value == null} aria-label="5 minutes later">
          +5
        </button>
        <button class="timeset__step timeset__step--now" onClick={() => set(now)} disabled={value == null}>
          Now
        </button>
      </div>
      <div class="timeset__note" role="status">
        {note ??
          (value == null
            ? `Now (${formatClockTime(now)}). ${kind === 'in' ? 'Got here earlier' : 'Finished earlier'}? Set the time, then enter your PIN.`
            : `Counts as ${formatClockTime(value)} · ${formatDuration(diff)} before this tap (${formatClockTime(now)}). Both times are saved.`)}
      </div>
    </div>
  );
}

/** "Fix my times": a person corrects their own open or same-day entry with their PIN. */
function FixTimes({
  entries,
  entryId,
  onPick,
  inT,
  outT,
  setIn,
  setOut,
}: {
  entries: TimeEntry[];
  entryId: string;
  onPick: (id: string) => void;
  inT: string;
  outT: string;
  setIn: (v: string) => void;
  setOut: (v: string) => void;
}) {
  const e = entries.find((x) => x.entry_id === entryId);
  if (!e) return <div class="timeset__note">No entry today to correct. Ask an admin to add one.</div>;
  const span = (x: TimeEntry) => `${formatClockTime(Date.parse(x.clock_in_at))}–${x.clock_out_at ? formatClockTime(Date.parse(x.clock_out_at)) : 'still in'}`;
  return (
    <div class="timeset timeset--fix">
      {entries.length > 1 && (
        <div class="chips timeset__entries" role="group" aria-label="Which entry">
          {entries.map((x) => (
            <button key={x.entry_id} class={`chip ${x.entry_id === entryId ? 'chip--on' : ''}`} onClick={() => onPick(x.entry_id)}>
              {span(x)}
            </button>
          ))}
        </div>
      )}
      <div class="timeset__row timeset__row--fix">
        <label>
          Clock in
          <input class="timeset__input" type="time" value={inT} onChange={(ev) => setIn((ev.currentTarget as HTMLInputElement).value)} />
        </label>
        {e.clock_out_at ? (
          <label>
            Clock out
            <input class="timeset__input" type="time" value={outT} onChange={(ev) => setOut((ev.currentTarget as HTMLInputElement).value)} />
          </label>
        ) : (
          <span class="timeset__open">Still clocked in</span>
        )}
      </div>
      <div class="timeset__note">
        Today only, no future times, clock-out after clock-in. The change is saved with the original tap times. Anything else: ask an admin.
      </div>
    </div>
  );
}

/**
 * Clock-in / clock-out sheet for one person: a time control that defaults to now, then
 * their personal PIN (from the login screen or their icon). "Fix my times" lets them
 * correct their own entry from today.
 */
function StaffSheet({ p }: { p: { staff: StaffMember; action: 'in' | 'out' | 'fix' } }) {
  const close = () => (staffPin.value = null);
  const state = staffStatesNow.value.find((s) => s.staff.staffId === p.staff.staffId);
  const open = state?.status === 'in' ? state.entry : null;
  const own = ownEntriesToday(p.staff.staffId);
  const [at, setAt] = useState<number | null>(null);
  const [fixId, setFixId] = useState<string>(own[own.length - 1]?.entry_id ?? '');
  const fixEntry = own.find((x) => x.entry_id === fixId);
  const [inT, setIn] = useState(fixEntry ? formatHhmm(Date.parse(fixEntry.clock_in_at)) : '');
  const [outT, setOut] = useState(fixEntry?.clock_out_at ? formatHhmm(Date.parse(fixEntry.clock_out_at)) : '');
  const pick = (id: string) => {
    const x = own.find((y) => y.entry_id === id);
    setFixId(id);
    setIn(x ? formatHhmm(Date.parse(x.clock_in_at)) : '');
    setOut(x?.clock_out_at ? formatHhmm(Date.parse(x.clock_out_at)) : '');
  };
  const natural: 'in' | 'out' = open ? 'out' : 'in';
  const go = (action: 'in' | 'out' | 'fix') => (staffPin.value = { staff: p.staff, action });

  const title = p.action === 'fix' ? `${p.staff.label} — fix my times` : `${p.staff.label} — clock ${p.action === 'out' ? 'out' : 'in'}`;
  const lede =
    p.action === 'fix'
      ? 'Correct today’s times, then enter your PIN and tap Save.'
      : p.action === 'out'
        ? `Clocked in at ${open ? formatClockTime(Date.parse(open.clock_in_at)) : '—'}${
            open ? ` (${formatDuration(Math.max(0, Math.round((clock.now() - Date.parse(open.clock_in_at)) / 60_000)))} so far)` : ''
          }. Enter your PIN and tap Clock out.`
        : 'Set the time if you arrived earlier, then enter your PIN and tap Clock in.';
  return (
    <div class="modal-wrap scrim--dim staffpin-wrap" style={{ zIndex: 62 }} onClick={close}>
      <PinPad
        alpha
        key={`${p.staff.staffId}-${p.action}`}
        title={title}
        lede={lede}
        dock
        confirmLabel={p.action === 'fix' ? 'Save' : p.action === 'out' ? 'Clock out' : 'Clock in'}
        top={
          <div class="staffpin__who">
            <Avatar staff={p.staff} size={56} />
            <span class={`gate-coach__role gate-coach__role--${roleClass(p.staff)}`}>{p.staff.role}</span>
          </div>
        }
        middle={
          <>
            {p.action === 'fix' ? (
              <FixTimes entries={own} entryId={fixId} onPick={pick} inT={inT} outT={outT} setIn={setIn} setOut={setOut} />
            ) : (
              <TimeSetter kind={p.action} value={at} onChange={setAt} afterMs={p.action === 'out' && open ? Date.parse(open.clock_in_at) : undefined} />
            )}
            {p.action === 'fix' ? (
              <button class="linkbtn staffpin__switch" onClick={() => go(natural)}>
                Back to clock {natural}
              </button>
            ) : (
              own.length > 0 && (
                <button class="linkbtn staffpin__switch" onClick={() => go('fix')}>
                  Fix my times today
                </button>
              )
            )}
          </>
        }
        onCancel={close}
        onSubmit={async (pin) => {
          let res: { ok: boolean; message?: string };
          if (p.action === 'fix') {
            if (!fixEntry) return { ok: false, message: 'No entry today to correct. Ask an admin.' };
            if (!/^\d{2}:\d{2}$/.test(inT) || (fixEntry.clock_out_at && !/^\d{2}:\d{2}$/.test(outT))) return { ok: false, message: 'Enter the time first.' };
            res = await correctOwnEntry(p.staff, pin, fixEntry.entry_id, {
              clockInMs: zonedTimeToMs(fixEntry.date, inT),
              clockOutMs: fixEntry.clock_out_at ? zonedTimeToMs(fixEntry.date, outT) : null,
            });
          } else if (p.action === 'out') res = await clockOutStaff(p.staff, pin, at ?? undefined);
          else res = await clockInStaff(p.staff, pin, at ?? undefined);
          if (res.ok) close();
          return res;
        }}
      />
    </div>
  );
}

export function StaffPinOverlay() {
  const p = staffPin.value;
  if (!p) return null;
  return <StaffSheet key={`${p.staff.staffId}-${p.action}`} p={p} />;
}

// ---------- Admin: Time entries ----------

const METHOD_LABEL: Record<string, string> = {
  manual: 'Manual',
  auto_end_of_night: 'Auto clock-out',
  admin_edit: 'Admin edit',
};

function EditEntry({ entry, onDone }: { entry: TimeEntry; onDone: (e: TimeEntry | null) => void }) {
  const [inT, setIn] = useState(formatHhmm(Date.parse(entry.clock_in_at)));
  const [outT, setOut] = useState(entry.clock_out_at ? formatHhmm(Date.parse(entry.clock_out_at)) : '');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setMsg(null);
    if (!reason.trim()) return setMsg('A reason is required.');
    if (!/^\d{2}:\d{2}$/.test(inT)) return setMsg('Enter a clock-in time.');
    setBusy(true);
    try {
      const updated = await saveAdminEdit(entry, {
        clockInMs: zonedTimeToMs(entry.date, inT),
        clockOutMs: outT ? zonedTimeToMs(entry.date, outT) : null,
        reason,
      });
      onDone(updated);
    } catch (err) {
      setMsg(err instanceof TimeEditError ? err.message : err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="te-edit" role="group" aria-label={`Edit ${entry.staff_name} ${entry.date}`}>
      <div class="te-edit__title">
        Edit {entry.staff_name} · {formatShortDay(entry.date)}
        {entry.needs_review && <span class="te-pill te-pill--review">Needs review</span>}
      </div>
      <div class="te-edit__row">
        <label>
          Clock in
          <input type="time" value={inT} onInput={(e) => setIn((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label>
          Clock out
          <input type="time" value={outT} onInput={(e) => setOut((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label class="te-edit__reason">
          Reason (required)
          <input
            type="text"
            value={reason}
            placeholder="e.g. Forgot to clock out; left at 6:20 pm"
            onInput={(e) => setReason((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
      </div>
      {msg && <div class="form-error">{msg}</div>}
      <div class="te-edit__btns">
        <button class="btn" onClick={() => onDone(null)}>
          Cancel
        </button>
        <button class="btn btn--dark" disabled={busy} onClick={save}>
          Save edit
        </button>
      </div>
    </div>
  );
}

/** Under a time in the admin table: the real tap time, when the entered time differs from it. */
function TapNote({ entered, tapped }: { entered: string | null; tapped: string | null | undefined }) {
  if (!entered || !tapped) return null;
  const diff = Math.round((Math.floor(Date.parse(entered) / 60_000) * 60_000 - Math.floor(Date.parse(tapped) / 60_000) * 60_000) / 60_000);
  if (!diff) return null;
  return (
    <small class="te-tap" title="The time the button was really tapped on the iPad">
      tapped {formatClockTime(Date.parse(tapped))} ({diff < 0 ? '−' : '+'}
      {formatDuration(Math.abs(diff))})
    </small>
  );
}

/** Admin adds an entry for someone who forgot to clock in (both times + a reason). */
function AddEntry({ onDone }: { onDone: (e: TimeEntry | null) => void }) {
  const staff = todaySchedule.value?.staff ?? [];
  const [who, setWho] = useState(staff[0]?.staffId ?? '');
  const [date, setDate] = useState(tcToday.value);
  const [inT, setIn] = useState('');
  const [outT, setOut] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const person = staff.find((s) => s.staffId === who);
  const save = async () => {
    setMsg(null);
    if (!person) return setMsg('Pick a person.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setMsg('Pick a date.');
    if (!/^\d{2}:\d{2}$/.test(inT) || !/^\d{2}:\d{2}$/.test(outT)) return setMsg('Enter both clock-in and clock-out times.');
    if (!reason.trim()) return setMsg('A reason is required.');
    setBusy(true);
    try {
      onDone(await addMissingEntry({ staff: person, clockInMs: zonedTimeToMs(date, inT), clockOutMs: zonedTimeToMs(date, outT), reason }));
    } catch (err) {
      setMsg(err instanceof TimeEditError ? err.message : err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };
  if (!staff.length) return <div class="te-edit form-error">The staff list isn’t loaded (no wifi?). Try again when it is.</div>;
  return (
    <div class="te-edit te-add" role="group" aria-label="Add a missing entry">
      <div class="te-edit__title">Add a missing entry (someone forgot to clock in)</div>
      <div class="te-edit__row">
        <label>
          Person
          <select value={who} onChange={(e) => setWho((e.currentTarget as HTMLSelectElement).value)}>
            {staff.map((s) => (
              <option key={s.staffId} value={s.staffId}>
                {s.label} ({s.role})
              </option>
            ))}
          </select>
        </label>
        <label>
          Date
          <input type="date" value={date} max={tcToday.value} min={addDays(tcToday.value, -62)} onInput={(e) => setDate((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label>
          Clock in
          <input type="time" value={inT} onInput={(e) => setIn((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label>
          Clock out
          <input type="time" value={outT} onInput={(e) => setOut((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label class="te-edit__reason">
          Reason (required)
          <input type="text" value={reason} placeholder="e.g. Forgot to clock in; coached 4:00 and 5:05" onInput={(e) => setReason((e.currentTarget as HTMLInputElement).value)} />
        </label>
      </div>
      {msg && <div class="form-error">{msg}</div>}
      <div class="te-edit__btns">
        <button class="btn" onClick={() => onDone(null)}>
          Cancel
        </button>
        <button class="btn btn--dark" disabled={busy} onClick={save}>
          Add entry
        </button>
      </div>
    </div>
  );
}

export function TimeEntriesScreen() {
  const session = timeEntriesSession.value;
  const [entries, setEntries] = useState<TimeEntry[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [coach, setCoach] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [reviewOnly, setReviewOnly] = useState(false);
  const [period, setPeriod] = useState<string>('');
  const [editing, setEditing] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (!session) {
      setEntries(null);
      setEditing(null);
      setAdding(false);
      setError(null);
      return;
    }
    let alive = true;
    loadAllEntries(session.token)
      .then((r) => {
        if (!alive) return;
        setEntries(r.entries);
        setOffline(r.offline);
      })
      .catch((err) => alive && setError(err instanceof Error ? err.message : 'Could not load time entries.'));
    return () => {
      alive = false;
    };
  }, [session?.token]);

  const coaches = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of entries ?? []) m.set(e.staff_id, e.staff_name);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [entries]);

  const periods = useMemo(() => Array.from(new Set((entries ?? []).map((e) => e.pay_period))).sort().reverse(), [entries]);
  const shown = (entries ?? []).filter(
    (e) =>
      (coach === 'all' || e.staff_id === coach) &&
      (!dateFilter || e.date === dateFilter) &&
      (!period || e.pay_period === period) &&
      (!reviewOnly || e.needs_review),
  );
  const total = shown.reduce((n, e) => n + (e.duration_minutes ?? 0), 0);
  // Hours per person for what's shown (pay is assumed hourly; best judgment).
  const perPerson = useMemo(() => {
    const m = new Map<string, { name: string; minutes: number; review: number }>();
    for (const e of shown) {
      const cur = m.get(e.staff_id) ?? { name: e.staff_name, minutes: 0, review: 0 };
      cur.minutes += e.duration_minutes ?? 0;
      if (e.needs_review) cur.review += 1;
      m.set(e.staff_id, cur);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [shown]);
  const reviewCount = (entries ?? []).filter((e) => e.needs_review).length;

  if (!session) return null;
  return (
    <div class="modal-wrap scrim--dim" onClick={closeTimeEntries}>
      <div class="sheet timesheet" role="dialog" aria-label="Time entries" onClick={(e) => e.stopPropagation()}>
        <div class="timesheet__head">
          <div>
            <h2>Time entries</h2>
            <p>
              Staff hours for payroll, paid by the hour. TEST data on this iPad only; nothing is sent anywhere.
              {offline && ' Offline: showing entries from this iPad only.'}
            </p>
          </div>
          <div class="timesheet__actions">
            <button class="btn" onClick={() => setAdding(!adding)}>
              + Add missing entry
            </button>
            <button class="btn" disabled={!shown.length} onClick={() => downloadCsv(shown)}>
              Export CSV ({shown.length})
            </button>
            <button class="btn btn--dark" onClick={closeTimeEntries}>
              Done
            </button>
          </div>
        </div>
        <div class="timesheet__filters">
          <div class="chips" role="group" aria-label="Person">
            <button class={`chip ${coach === 'all' ? 'chip--on' : ''}`} onClick={() => setCoach('all')}>
              Everyone
            </button>
            {coaches.map(([id, name]) => (
              <button key={id} class={`chip ${coach === id ? 'chip--on' : ''}`} onClick={() => setCoach(id)}>
                {name}
              </button>
            ))}
          </div>
          <label class="timesheet__date">
            Date
            <input type="date" value={dateFilter} onInput={(e) => setDateFilter((e.currentTarget as HTMLInputElement).value)} />
            {dateFilter && (
              <button class="linkbtn" onClick={() => setDateFilter('')}>
                All dates
              </button>
            )}
            <button class="linkbtn" onClick={() => setDateFilter(tcToday.value)}>
              Today
            </button>
          </label>
          <label class="timesheet__date">
            Pay period
            <select value={period} onChange={(e) => setPeriod((e.currentTarget as HTMLSelectElement).value)}>
              <option value="">All</option>
              {periods.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <button class={`chip ${reviewOnly ? 'chip--on' : ''}`} onClick={() => setReviewOnly(!reviewOnly)}>
            Needs review ({reviewCount})
          </button>
        </div>
        {adding && (
          <AddEntry
            onDone={(e) => {
              setAdding(false);
              if (e) setEntries((list) => [e, ...(list ?? [])].sort((a, b) => Date.parse(b.clock_in_at) - Date.parse(a.clock_in_at)));
            }}
          />
        )}
        {error && <div class="form-error">{error}</div>}
        {!entries && !error && <div class="loading">Loading time entries…</div>}
        {entries && (
          <div class="timesheet__table-wrap">
            <table class="timesheet__table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Staff</th>
                  <th>In</th>
                  <th>Out</th>
                  <th>How it closed</th>
                  <th class="num">Hours</th>
                  <th>Classes</th>
                  <th>Review</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={9} class="timesheet__empty">
                      No time entries match.
                    </td>
                  </tr>
                )}
                {shown.map((e) => (
                  <Fragment key={e.entry_id}>
                    <tr class={`${e.needs_review ? 'te-row--review' : ''} ${!e.clock_out_at ? 'te-row--open' : ''}`}>
                      <td>{formatShortDay(e.date)}</td>
                      <td>
                        <b>{e.staff_name}</b>
                        <small>{e.role}</small>
                      </td>
                      <td>
                        {formatClockTime(Date.parse(e.clock_in_at))}
                        <TapNote entered={e.clock_in_at} tapped={e.clock_in_tapped_at} />
                      </td>
                      <td>
                        {e.clock_out_at ? formatClockTime(Date.parse(e.clock_out_at)) : <span class="te-pill te-pill--open">Open</span>}
                        <TapNote entered={e.clock_out_at} tapped={e.clock_out_tapped_at} />
                      </td>
                      <td>
                        {e.clock_out_method ? METHOD_LABEL[e.clock_out_method] ?? e.clock_out_method : '—'}
                        {e.edit_reason && <small title={e.edit_reason}>“{e.edit_reason}”</small>}
                        {e.clock_out_method === 'auto_end_of_night' && e.last_seen_at && (
                          <small>iPad last seen {formatClockTime(Date.parse(e.last_seen_at))}</small>
                        )}
                        {(e.edit_history ?? []).length > 0 && (
                          <button class="linkbtn te-history-btn" onClick={() => setHistoryOpen(historyOpen === e.entry_id ? null : e.entry_id)}>
                            History ({e.edit_history.length})
                          </button>
                        )}
                      </td>
                      <td class="num">{e.duration_minutes != null ? (e.duration_minutes / 60).toFixed(2) : '—'}</td>
                      <td>
                        <small>{e.classes_covered.length ? `${e.classes_covered.length} class${e.classes_covered.length > 1 ? 'es' : ''}` : '—'}</small>
                      </td>
                      <td>{e.needs_review ? <span class="te-pill te-pill--review">Needs review</span> : <span class="te-ok">OK</span>}</td>
                      <td>
                        <button class="btn btn--sm" onClick={() => setEditing(editing === e.entry_id ? null : e.entry_id)}>
                          Edit
                        </button>
                      </td>
                    </tr>
                    {historyOpen === e.entry_id && (
                      <tr class="te-row--history">
                        <td colSpan={9}>
                          <b>Edit history</b> · tapped in {e.clock_in_tapped_at ? formatClockTime(Date.parse(e.clock_in_tapped_at)) : '— (added by admin)'}
                          {e.clock_out_at && <> · tapped out {e.clock_out_tapped_at ? formatClockTime(Date.parse(e.clock_out_tapped_at)) : '— (no tap)'}</>}
                          <ol>
                            {e.edit_history.map((h, i) => (
                              <li key={i}>{describeHistoryItem(h)}</li>
                            ))}
                          </ol>
                        </td>
                      </tr>
                    )}
                    {editing === e.entry_id && (
                      <tr class="te-row--editing">
                        <td colSpan={9}>
                          <EditEntry
                            entry={e}
                            onDone={(u) => {
                              setEditing(null);
                              if (u) setEntries((list) => (list ?? []).map((x) => (x.entry_id === u.entry_id ? u : x)));
                            }}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {perPerson.length > 0 && (
          <div class="timesheet__totals" aria-label="Hours per person">
            {perPerson.map((p) => (
              <span key={p.name} class="timesheet__total">
                <b>{p.name}</b> {(p.minutes / 60).toFixed(2)} h{p.review ? <em> · {p.review} to review</em> : null}
              </span>
            ))}
          </div>
        )}
        <div class="timesheet__foot">
          {shown.length} entr{shown.length === 1 ? 'y' : 'ies'} · {(total / 60).toFixed(2)} hours closed · pay period = calendar month
          ({tcToday.value.slice(0, 7)}) · auto clock-out closes an entry still open {TT.autoClockOutAfterLastClassMinutes / 60} h after
          the last class, at last class end + {TT.autoClockOutAtLastClassEndPlusMinutes} min
        </div>
      </div>
    </div>
  );
}
