import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PayrollShift } from '../api';
import { dateInTz, STUDIO_TZ } from '../domain/dates';
import { clockAskPerson, clockNotice, clockNoticeOwner } from '../state/clockNotice';
import { CLOCK_IN_AFTER_MIN, CLOCK_IN_QUICK_MIN, clockInChoices, confirmClockIn, editClockTime, menuClock, payrollBusy, payrollError } from '../state/payrollClock';
/** v1.14.43 (CALAHR 23 Nov J): the welcome / clocked-in notice stays 5 s (3 s was too short to read). */
export const CLOCK_NOTICE_MS = 5_000;

export const clockTime = (at: string) => new Date(at).toLocaleTimeString('en-US', { timeZone: STUDIO_TZ, hour: 'numeric', minute: '2-digit' });
const hhmm = (at: string) => new Date(at).toLocaleTimeString('en-GB', { timeZone: STUDIO_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function ClockTimePicker({ shift, month, field, onSaved, from = 'notice' }: { shift: PayrollShift; month: string; field: 'in' | 'out'; onSaved: () => void; from?: 'notice' | 'hours' }) {
  const now = Date.now();
  // v1.14.68 (Gemini LIVE review MED-2): a clock-in time may be up to 1 hour ahead (as when clocking in); a clock-out never ahead.
  // A saved time ahead of now stays pickable, so opening the picker never moves it.
  const ahead = field === 'in' ? CLOCK_IN_AFTER_MIN * 60_000 : 0;
  const maxAt = Math.min(now + ahead, Date.parse(`${dateInTz(now)}T23:55:00-10:00`));
  const max = hhmm(new Date(maxAt).toISOString());
  const options = Array.from({ length: 288 }, (_, n) => `${String(Math.floor(n / 12)).padStart(2, '0')}:${String(n % 12 * 5).padStart(2, '0')}`).filter((t) => t <= max);
  const [time, setTime] = useState(() => {
    const saved = hhmm(field === 'in' ? shift.inAt : shift.outAt!);
    return options.includes(saved) ? saved : options[options.length - 1];
  });
  return <div class="clock-picker">
    <label>Time (HST) <select aria-label="Clock time" value={time} onChange={(e) => setTime(e.currentTarget.value)}>{options.map((t) => <option key={t} value={t}>{clockTime(`${dateInTz(now)}T${t}:00-10:00`)}</option>)}</select></label>
    <p>{field === 'in' ? 'Today only: up to 1 hour from now, no overlapping shifts.' : 'Today only, not later than now, no overlapping shifts.'}</p>
    {payrollError.value && <p role="alert">{payrollError.value}</p>}
    <button type="button" class="msg-btn msg-btn--primary" disabled={payrollBusy.value || !options.includes(time)} onClick={() => void editClockTime(shift, month, field, time, from).then((ok) => { if (ok) onSaved(); })}>{payrollBusy.value ? 'Saving…' : 'Save'}</button>
  </div>;
}
/**
 * v1.14.57 (Gabe, 23 Nov 2:51 PM): the Clock in window, after sign-in and from the menu. The coach picks the time (5-minute steps,
 * 2 hours before now to 1 hour after, default now; quick buttons plus a 5-minute list); nothing is saved until they tap Clock in.
 */
export function ClockInPicker({ name, onClose }: { name: string; onClose: () => void }) {
  const [{ options, defaultAt }] = useState(() => clockInChoices(Date.now()));
  const [at, setAt] = useState(defaultAt);
  const later = Date.parse(at) > Date.now() + 60_000;
  return <div class="clock-picker" data-testid="clock-in-window">
    <p class="ptext__lede">Welcome, Coach {name}! Clock in?</p>
    <div class="clock-quick" role="group" aria-label="Quick clock-in times">
      {CLOCK_IN_QUICK_MIN.map((m) => {
        const t = new Date(Date.parse(defaultAt) + m * 60_000).toISOString();
        return <button key={m} type="button" class={`chip ${at === t ? 'chip--on' : ''}`} aria-pressed={at === t} onClick={() => setAt(t)}>{m === 0 ? 'Now' : m < 0 ? (m % 60 === 0 ? `${-m / 60} hr ago` : `${-m} min ago`) : (m % 60 === 0 ? `+${m / 60} hr` : `+${m} min`)}</button>;
      })}
    </div>
    <label>Clock-in time (HST) <select aria-label="Clock-in time" value={at} onChange={(e) => setAt(e.currentTarget.value)}>
      {options.map((t) => <option key={t} value={t}>{clockTime(t)}{t === defaultAt ? ' (now)' : ''}</option>)}
    </select></label>
    <p class="office__hint">From 2 hours ago to 1 hour from now.{later ? ` Your shift starts at ${clockTime(at)}.` : ''}</p>
    {payrollError.value && <p role="alert">{payrollError.value}</p>}
    <button type="button" class="msg-btn msg-btn--primary" data-testid="clock-in-confirm" disabled={payrollBusy.value || !clockAskPerson.value} onClick={() => void confirmClockIn(at)}>{payrollBusy.value ? 'Saving…' : `Clock in at ${clockTime(at)}`}</button>
    <button type="button" class="msg-btn msg-btn--ghost" data-testid="clock-in-not-now" disabled={payrollBusy.value} onClick={onClose}>Not now</button>
  </div>;
}

export function ClockNoticePopup() {
  const notice = clockNotice.value;
  const [editing, setEditing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useLayoutEffect(() => {
    stop();
    setEditing(false);
    payrollError.value = null;
    if (notice && notice.kind === 'outside') timer.current = setTimeout(() => { clockNotice.value = null; }, CLOCK_NOTICE_MS); // v1.14.43 (CALAHR J): 5 s, time to read it
    return stop;
  }, [notice]);
  if (!notice) return null;
  // v1.14.68 (Gemini LIVE review HIGH-1): closing also forgets whose shift it showed (and their proof)
  const close = () => { if (!payrollBusy.value) { stop(); clockNotice.value = null; clockAskPerson.value = null; clockNoticeOwner.value = null; } };
  if (notice.kind === 'ask') return <div class="modal-wrap scrim--dim clock-notice" style={{ zIndex: 94 }}>
    <div class="ptext" role="dialog" aria-modal="true" aria-label="Clock in">
      <button class="icon-btn" type="button" aria-label="Close clock in" onClick={close} disabled={payrollBusy.value}>×</button>
      <ClockInPicker name={notice.name} onClose={close} />
    </div>
  </div>;
  const timed = notice.kind === 'in' || notice.kind === 'out' ? notice : null;
  return <div class="modal-wrap scrim--dim clock-notice" style={{ zIndex: 94 }}>
    <div class="ptext" role="dialog" aria-modal="true" aria-label="Coach time clock" onPointerDown={stop} onTouchStart={stop} onMouseDown={stop} onFocusIn={stop}>
      <button class="icon-btn" type="button" aria-label="Close clock notice" onClick={close} disabled={payrollBusy.value}>×</button>
      {timed ? <>
        <p class="ptext__lede">{timed.kind === 'in' ? (timed.already ? `Coach ${timed.name}, you're already clocked in since ` : `Welcome, Coach ${timed.name}! You're clocked in since `) : `Clocked out at `}
          <button type="button" class="clock-notice__time" onClick={() => { stop(); setEditing(true); }}>{clockTime(timed.kind === 'in' ? timed.shift.inAt : timed.shift.outAt! )}</button>{timed.kind === 'in' ? '.' : ''}
        </p>
        <p class="office__hint" data-testid="clock-notice-stay">This stays here until you tap Done. Tap the time to correct it.</p>
        {editing && <ClockTimePicker shift={timed.shift} month={timed.month} field={timed.kind} onSaved={close} />}
      </> : notice.kind === 'outside' ? <p class="ptext__lede">Welcome, {notice.name}. FYI, you're not clocked in. You can clock in from the menu if you wish.</p>
        : notice.kind === 'not_in' ? <><p class="ptext__lede">You're not clocked in</p><button class="msg-btn msg-btn--primary" onClick={() => { close(); void menuClock('in'); }}>Clock in</button></>
        : <p role="alert">{notice.kind === 'error' ? notice.message : ''}</p>}
      <button type="button" class="msg-btn msg-btn--ghost" onClick={close} disabled={payrollBusy.value}>{notice.kind === 'outside' ? 'OK' : 'Done'}</button>
    </div>
  </div>;
}
