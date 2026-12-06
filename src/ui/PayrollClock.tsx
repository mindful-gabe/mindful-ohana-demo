import { dateInTz } from '../domain/dates';
import { ClockTimePicker } from './ClockNotice';
import { clockV2On, menuClock } from '../state/payrollClock';
// v1.13.0 (Gabe t278u): "Clock in" and "My hours" in the coach menu. One sheet, two tabs. Personal PIN first.
// It records time and shows hours and pay. It never sends, exports or pays anything (the pay maths is on the server).
import { useEffect, useState } from 'preact/hooks';
import type { PayrollShift, PayType } from '../api';
import { STUDIO_TZ } from '../domain/dates';
import { clockTap, closePayroll, dollars, hm, loadPayroll, openPayroll, payrollBusy, payrollData, payrollError, payrollOpen } from '../state/payrollClock';
import { ClockGlyph, ReceiptGlyph } from './CoachMenu';
import { statementWeeks, weekLabel } from '../domain/contractorStatement';
import { loadPaperwork, loadTimeOff, markPaperwork, paperwork, paperworkBusy, paperworkError, timeOff, timeOffBusy, timeOffError, writeTimeOff } from '../state/contractorPaperwork';
import { addDays, formatMonthDay } from '../domain/dates';
import { ContractorPayHistoryTab } from './ContractorPayHistory';
import { ContractorClassesTab } from './ContractorClasses';
import { timeOffDraftDate } from '../state/contractorClasses';

const zone = STUDIO_TZ === 'Pacific/Honolulu' ? ' HST' : '';
const t12 = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: STUDIO_TZ });
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: STUDIO_TZ });
const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function ClockInTile() {
  return (
    <button type="button" class="office-btn" onClick={() => void openPayroll('clock')} aria-label="Clock in or out" title="Clock in or out (your personal passcode)" data-testid="tile-clockin">
      <ClockGlyph />
      <span class="office-btn__label">Clock in</span>
    </button>
  );
}
export function MyHoursTile() {
  return (
    <button type="button" class="office-btn" onClick={() => void openPayroll('hours')} aria-label="My hours" title="My hours and pay (your personal passcode)" data-testid="tile-myhours">
      <ReceiptGlyph />
      <span class="office-btn__label">My hours</span>
    </button>
  );
}

function statusText(s: PayrollShift) {
  if (s.status === 'open') return 'Clocked in';
  if (s.status === 'needs_review') return 'Needs review';
  if (s.status === 'needs_fix') return 'Needs a fix';
  return '';
}

export function PayrollSheet() {
  const tab = payrollOpen.value;
  const [editing, setEditing] = useState<{ shift: PayrollShift; field: 'in' | 'out' } | null>(null);
  const [payType, setPayType] = useState<PayType>('Standard');
  if (!tab) return null;
  const d = payrollData.value;
  const busy = payrollBusy.value;
  const open = d?.open ?? null;
  const fixNeeded = !!d?.shifts.some((s) => s.status === 'needs_fix' || s.status === 'needs_review');
  const hasEvents = d?.rate?.eventsCents != null;
  return (
    <div class="modal-wrap scrim--dim" style={{ zIndex: 90 }} onClick={closePayroll}>
      <div class={`ptext payroll ${tab === 'statement' || tab === 'history' || tab === 'classes' ? 'payroll--statement' : ''}`} role="dialog" aria-modal="true" aria-label="Clock in and my hours" onClick={(e) => e.stopPropagation()}>
        <div class="payroll__tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'clock'} class={`chip ${tab === 'clock' ? 'chip--on' : ''}`} onClick={() => (payrollOpen.value = 'clock')}>
            Clock in
          </button>
          <button type="button" role="tab" aria-selected={tab === 'hours'} class={`chip ${tab === 'hours' ? 'chip--on' : ''}`} onClick={() => (payrollOpen.value = 'hours')}>
            My hours
          </button>
          {d?.contractorApp && (
            <button type="button" role="tab" aria-selected={tab === 'classes'} class={`chip ${tab === 'classes' ? 'chip--on' : ''}`} onClick={() => (payrollOpen.value = 'classes')} data-testid="tab-classes">
              My classes
            </button>
          )}
          {d?.contractorApp && (
            <button type="button" role="tab" aria-selected={tab === 'statement'} class={`chip ${tab === 'statement' ? 'chip--on' : ''}`} onClick={() => (payrollOpen.value = 'statement')} data-testid="tab-statement">
              Statement
            </button>
          )}
          {d?.contractorApp && (
            <button type="button" role="tab" aria-selected={tab === 'history'} class={`chip ${tab === 'history' ? 'chip--on' : ''}`} onClick={() => (payrollOpen.value = 'history')} data-testid="tab-history">
              History
            </button>
          )}
          {d?.contractorApp && (
            <button type="button" role="tab" aria-selected={tab === 'paperwork'} class={`chip ${tab === 'paperwork' ? 'chip--on' : ''}`} onClick={() => (payrollOpen.value = 'paperwork')} data-testid="tab-paperwork">
              Paperwork
            </button>
          )}
          {d?.contractorApp && (
            <button type="button" role="tab" aria-selected={tab === 'timeoff'} class={`chip ${tab === 'timeoff' ? 'chip--on' : ''}`} onClick={() => (payrollOpen.value = 'timeoff')} data-testid="tab-timeoff">
              Time off
            </button>
          )}
        </div>
        {d && <h2>{d.me.label}</h2>}
        {payrollError.value && <div class="office__error" role="alert">{payrollError.value}</div>}
        {!d && !payrollError.value && <p class="ptext__lede">{busy ? 'Loading…' : 'Waiting for your personal passcode…'}</p>}
        {d && !d.me.mapped && <div class="office__error">Your name is not set up for pay yet. Ask Gabe to map you in Admin › Pay &amp; hours.</div>}

        {d && tab === 'clock' && (
          <>
            {open && open.status === 'open' ? (
              <p class="payroll__state payroll__state--in" data-testid="payroll-state">
                Clocked in since <b>{t12(open.inAt)}{zone}</b> ({open.payType}) · {hm(open.minutes)} so far
              </p>
            ) : fixNeeded ? (
              <p class="payroll__state payroll__state--fix" data-testid="payroll-state">
                Your last shift was never clocked out. Ask Gabe to fix it, then you can clock in again.
              </p>
            ) : (
              <p class="payroll__state" data-testid="payroll-state">Not clocked in.</p>
            )}
            {!open && !fixNeeded && (
              <>
                {hasEvents && (
                  <div class="chips" role="radiogroup" aria-label="Pay type">
                    {(['Standard', 'Event'] as const).map((t) => (
                      <button key={t} type="button" role="radio" aria-checked={payType === t} class={`chip ${payType === t ? 'chip--on' : ''}`} onClick={() => setPayType(t)}>
                        {t}
                      </button>
                    ))}
                  </div>
                )}
                <p class="payroll__hint">Friday Night Fun counts as Standard.{hasEvents ? ' Pick Event only for a special event.' : ''}</p>
                <button type="button" class="msg-btn msg-btn--primary payroll__go" disabled={busy || !d.me.mapped} onClick={() => void (clockV2On() ? menuClock('in') : clockTap('in', hasEvents ? payType : 'Standard'))}>
                  {busy ? 'Saving…' : 'Clock in now'}
                </button>
              </>
            )}
            {open && open.status === 'open' && (
              <button type="button" class="msg-btn msg-btn--primary payroll__go" disabled={busy} onClick={() => void (clockV2On() ? menuClock('out') : clockTap('out', 'Standard'))}>
                {busy ? 'Saving…' : 'Clock out now'}
              </button>
            )}
            <p class="payroll__hint">This month so far: <b>{hm(d.totals.roundedMinutes)}</b> hours.</p>
          </>
        )}

        {d && tab === 'hours' && (
          <>
            <div class="chips" role="radiogroup" aria-label="Month">
              {d.months.slice(0, 4).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={d.month === m} class={`chip ${d.month === m ? 'chip--on' : ''}`} onClick={() => void loadPayroll(m)}>
                  {monthName(m)}
                </button>
              ))}
            </div>
            <div class="payroll__sum" data-testid="payroll-total">
              <div><span>Hours</span><b>{hm(d.totals.roundedMinutes)}</b></div>
              <div><span>Pay</span><b>{dollars(d.totals.payCents)}</b></div>
              {d.rate && <div><span>Your rate</span><b>{d.rate.standardCents == null ? 'No rate (hours only)' : `${dollars(d.rate.standardCents)}/hr`}{d.rate.eventsCents != null ? ` · events ${dollars(d.rate.eventsCents)}` : ''}</b></div>}
            </div>
            {d.shifts.length === 0 ? (
              <p class="payroll__hint">No shifts this month.</p>
            ) : (
              <table class="payroll__table">
                <thead>
                  <tr><th>Day</th><th>In</th><th>Out</th><th>Hours</th><th>Type</th><th>Pay</th></tr>
                </thead>
                <tbody>
                  {d.shifts.map((s) => (
                    <tr key={s.id} class={s.status === 'needs_fix' || s.status === 'needs_review' ? 'payroll__row--fix' : ''}>
                      <td>{day(s.inAt)}</td>
                      <td>{clockV2On() && dateInTz(Date.parse(s.inAt)) === dateInTz(Date.now()) ? <button class="msg-btn msg-btn--ghost" onClick={() => { payrollError.value = null; setEditing({ shift: s, field: 'in' }); }}>{t12(s.inAt)}</button> : t12(s.inAt)}</td>
                      <td>{s.outAt && clockV2On() && dateInTz(Date.parse(s.outAt)) === dateInTz(Date.now()) ? <button class="msg-btn msg-btn--ghost" onClick={() => { payrollError.value = null; setEditing({ shift: s, field: 'out' }); }}>{t12(s.outAt)}</button> : s.outAt ? t12(s.outAt) : '—'}</td>
                      <td>{s.counted ? `${hm(s.roundedMinutes)}${s.minimumApplied ? ' (min)' : ''}` : statusText(s)}</td>
                      <td>{s.payType}</td>
                      <td>{s.counted ? dollars(s.payCents) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {editing && clockV2On() && <ClockTimePicker key={editing.shift.id + editing.field} shift={editing.shift} month={d.month} field={editing.field} onSaved={() => setEditing(null)} from="hours" />}
            {fixNeeded && <p class="payroll__hint payroll__hint--warn">A shift needs review and is excluded from totals. Tap today's time to correct it; ask Gabe to fix an earlier date.</p>}
            <p class="payroll__hint">Each shift is rounded to the nearest {d.roundMinutes} minutes{d.minShiftMinutes ? `, and a shift under ${d.minShiftMinutes} minutes is paid as ${d.minShiftMinutes}` : ''} ({zone.trim() || STUDIO_TZ} times). Taking a break? Clock out, then clock in again. This records your time; payments are handled separately.</p>
          </>
        )}
        {d && tab === 'classes' && d.contractorApp && <ContractorClassesTab />}
        {d && tab === 'statement' && d.contractorApp && <Statement />}
        {d && tab === 'history' && d.contractorApp && <ContractorPayHistoryTab />}
        {d && tab === 'paperwork' && d.contractorApp && <Paperwork />}
        {d && tab === 'timeoff' && d.contractorApp && <TimeOff />}
        <div class="ptext__actions">
          {(tab === 'statement' || tab === 'history' || tab === 'classes') && d?.contractorApp && (
            <button
              type="button"
              class="msg-btn msg-btn--ghost"
              onClick={() => window.print()}
              data-testid={tab === 'statement' ? 'statement-print' : tab === 'history' ? 'history-print' : 'classes-print'}
            >
              Print
            </button>
          )}
          <button type="button" class="msg-btn msg-btn--ghost" onClick={closePayroll}>Close</button>
        </div>
      </div>
    </div>
  );
}

/** v1.14.120 (MIMA_CONTRACTOR_APP): the contractor's own weekly pay statement for the chosen month. Read only. */
function Statement() {
  const d = payrollData.value!;
  const weeks = statementWeeks(d.shifts, d.month);
  const chipMonths = d.months.slice(0, 4).includes(d.month) ? d.months.slice(0, 4) : [...d.months.slice(0, 4), d.month];
  return (
    <div class="statement" data-testid="statement">
      <div class="chips no-print" role="radiogroup" aria-label="Month">
        {chipMonths.map((m) => (
          <button key={m} type="button" role="radio" aria-checked={d.month === m} class={`chip ${d.month === m ? 'chip--on' : ''}`} onClick={() => void loadPayroll(m)}>
            {monthName(m)}
          </button>
        ))}
      </div>
      <p class="statement__head">
        Pay statement · <b>{monthName(d.month)}</b> · independent contractor
        {d.rate && <> · {d.rate.standardCents == null ? 'no rate (hours only)' : `${dollars(d.rate.standardCents)}/hr`}{d.rate.eventsCents != null ? `, events ${dollars(d.rate.eventsCents)}/hr` : ''}</>}
      </p>
      {weeks.length === 0 && <p class="payroll__hint">No shifts this month.</p>}
      {weeks.map((w) => (
        <section key={w.start} class="statement__week" data-testid="statement-week">
          <h3>
            <span>Week of {weekLabel(w)}</span>
            <span class="statement__total">{hm(w.minutes)} h · {dollars(w.payCents)}</span>
          </h3>
          <ul>
            {w.shifts.map((s) => (
              <li key={s.id} class={s.counted ? '' : 'statement__nc'}>
                <span>{day(s.inAt)} · {t12(s.inAt)}–{s.outAt ? t12(s.outAt) : '…'}{s.payType === 'Event' ? ' · Event' : ''}</span>
                <span>{s.counted ? `${hm(s.roundedMinutes)}${s.minimumApplied ? ' (min)' : ''} · ${dollars(s.payCents)}` : statusText(s) || 'Not counted'}</span>
              </li>
            ))}
          </ul>
          {w.notCounted > 0 && <p class="payroll__hint payroll__hint--warn">{w.notCounted === 1 ? '1 shift is' : `${w.notCounted} shifts are`} not counted until {w.notCounted === 1 ? "it's" : "they're"} fixed. Ask Gabe.</p>}
          {w.partial && <p class="payroll__hint">This week runs into another month; those days are on that month's statement.</p>}
        </section>
      ))}
      <div class="payroll__sum" data-testid="statement-total">
        <div><span>Month hours</span><b>{hm(d.totals.roundedMinutes)}</b></div>
        <div><span>Month pay</span><b>{dollars(d.totals.payCents)}</b></div>
      </div>
      <p class="payroll__hint">Work weeks run Sunday to Saturday ({zone.trim() || STUDIO_TZ}). This is a record of your clocked time, not a payment or a tax form. As an independent contractor you handle your own GE and income taxes. Something wrong? Ask Gabe.</p>
    </div>
  );
}

/** v1.14.121 (MIMA_CONTRACTOR_APP): the contractor's own paperwork checklist. Ticks only; nothing is uploaded or typed. */
function Paperwork() {
  useEffect(() => {
    void loadPaperwork();
  }, []);
  const p = paperwork.value;
  const busy = paperworkBusy.value;
  if (!p) return <div class="paperwork">{paperworkError.value ? <div class="office__error" role="alert">{paperworkError.value} <button type="button" class="msg-btn msg-btn--ghost" onClick={() => void loadPaperwork()}>Try again</button></div> : <p class="payroll__hint">Loading…</p>}</div>;
  const left = p.items.filter((i) => !p.mine[i.key]).length;
  return (
    <div class="paperwork" data-testid="paperwork">
      <p class="statement__head">{left === 0 ? 'All done. Mahalo!' : `${left} of ${p.items.length} still to do.`} Tick each one once it's done.</p>
      {paperworkError.value && <div class="office__error" role="alert">{paperworkError.value}</div>}
      <ul class="paperwork__list">
        {p.items.map((i) => {
          const done = p.mine[i.key];
          return (
            <li key={i.key} class={done ? 'paperwork__item paperwork__item--done' : 'paperwork__item'}>
              <button type="button" role="checkbox" aria-checked={!!done} class="paperwork__tick" disabled={busy !== null} onClick={() => void markPaperwork(i.key, !done)} data-testid={`paperwork-${i.key}`}>
                <span class="paperwork__box" aria-hidden="true">{done ? '✓' : ''}</span>
                <span class="paperwork__label">{i.label}</span>
              </button>
              <small>
                {done ? `Done ${done.at}` : i.help}
                {!done && i.link && <> <a href={i.link} target="_blank" rel="noopener noreferrer">Open ↗</a></>}
              </small>
            </li>
          );
        })}
      </ul>
      <p class="payroll__hint">This list only remembers your ticks, so Gabe and Renee can see what's left. Never type tax numbers or bank details here; give paperwork to Gabe directly.</p>
    </div>
  );
}

const dayRange = (from: string, to: string) => (from === to ? formatMonthDay(from) : `${formatMonthDay(from)} – ${formatMonthDay(to)}`);

/** v1.14.126 (MIMA_CONTRACTOR_APP): tell Gabe about time off ahead of time, in writing (Contractor Welcome Kit). A note only. */
function TimeOff() {
  useEffect(() => {
    void loadTimeOff();
  }, []);
  const today = dateInTz(Date.now());
  const draft = timeOffDraftDate.value;
  const [from, setFrom] = useState(draft && draft >= today ? draft : addDays(today, 14));
  const [to, setTo] = useState(draft && draft >= today ? draft : addDays(today, 14));
  useEffect(() => {
    if (draft && draft >= today) {
      setFrom(draft);
      setTo(draft);
      timeOffDraftDate.value = null;
    }
  }, [draft, today]);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const list = timeOff.value;
  const save = async () => {
    setSaved(false);
    if (await writeTimeOff({ from, to: to < from ? from : to, note: note.trim() })) {
      setNote('');
      setSaved(true);
    }
  };
  return (
    <div class="timeoff" data-testid="timeoff">
      <p class="statement__head">Need time off? Let Gabe know as early as you can, so your classes can be covered.</p>
      <div class="timeoff__form">
        <label>First day<input type="date" value={from} min={today} onInput={(e) => { const v = (e.target as HTMLInputElement).value; setFrom(v); if (to < v) setTo(v); }} /></label>
        <label>Last day<input type="date" value={to} min={from} onInput={(e) => setTo((e.target as HTMLInputElement).value)} /></label>
        <label class="timeoff__note">Note for Gabe (optional)<input type="text" maxLength={200} value={note} placeholder="e.g. family trip; Milo can cover Thursday" onInput={(e) => setNote((e.target as HTMLInputElement).value)} /></label>
        <button type="button" class="msg-btn msg-btn--primary" disabled={timeOffBusy.value || !from} onClick={() => void save()} data-testid="timeoff-save">{timeOffBusy.value ? 'Saving…' : 'Save time off'}</button>
      </div>
      {saved && <p class="payroll__hint" role="status">Saved. Gabe and Renee see it in Pay &amp; hours. Talk to Gabe about cover too.</p>}
      {timeOffError.value && <div class="office__error" role="alert">{timeOffError.value}</div>}
      {list && list.length > 0 && (
        <ul class="timeoff__list">
          {list.map((x) => (
            <li key={x.id} class={x.withdrawnAt ? 'timeoff__item timeoff__item--off' : 'timeoff__item'} data-testid="timeoff-item">
              <span><b>{dayRange(x.from, x.to)}</b>{x.note ? ` · ${x.note}` : ''}{x.withdrawnAt ? ' · withdrawn' : ''}</span>
              {!x.withdrawnAt && x.to >= today && <button type="button" class="msg-btn msg-btn--ghost" disabled={timeOffBusy.value} onClick={() => void writeTimeOff({ id: x.id, withdraw: true })}>Withdraw</button>}
            </li>
          ))}
        </ul>
      )}
      {list && list.length === 0 && <p class="payroll__hint">No time off saved.</p>}
      <p class="payroll__hint">This is a written note for Gabe and Renee. Nothing is texted or emailed, and it doesn't change the class schedule.</p>
    </div>
  );
}
