// v1.13.0 (Gabe t278u): Office > Pay & hours (Admin). Everyone's hours and pay for a month, who maps to which pay name,
// the hourly rates (Admin PIN typed again to change), and fixes for a forgotten clock-out or a missing shift (a reason is
// required; the old times stay in the shift's history; nothing is deleted). Record only: no export, no sending, no paying.
import { displayTitle } from '../config/studio';
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, NetworkError, type ContractorPaperworkAll, type TimeOffAll, type PayrollAdminInput, type PayrollAdminView, type PayrollShift } from '../api';
import { STUDIO_TZ } from '../domain/dates';
import { dollars, hm } from '../state/payrollClock';

// v1.14.36 (item 8): the shared Admin-session helper (Admin elevation, or Office unlocked inside Admin)
import { adminToken } from '../state/adminSession';
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 8);
const t12 = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: STUDIO_TZ });
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: STUDIO_TZ });
const ymd = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: STUDIO_TZ });
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: STUDIO_TZ });
const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const errText = (e: unknown) => (e instanceof NetworkError ? "Couldn't reach the server. Nothing changed." : e instanceof ApiError && e.message ? e.message : "Couldn't save. Nothing changed.");

function FixForm({ coachKey, s, month, send, onDone }: { coachKey: string; s: PayrollShift; month: string; send: (i: PayrollAdminInput) => Promise<boolean>; onDone: () => void }) {
  const [inD, setInD] = useState(ymd(s.inAt));
  const [inT, setInT] = useState(hhmm(s.inAt));
  const [outD, setOutD] = useState(s.outAt ? ymd(s.outAt) : ymd(s.inAt));
  const [outT, setOutT] = useState(s.outAt ? hhmm(s.outAt) : '');
  const [type, setType] = useState(s.payType);
  const [reason, setReason] = useState('');
  const base = { coachKey, shiftId: s.id, fromMonth: s.inAt.slice(0, 7) === month ? month : s.inAt.slice(0, 7), reason: reason.trim(), month };
  return (
    <div class="payroll__fix" data-testid="payroll-fix">
      <label>In <input type="date" value={inD} onInput={(e) => setInD((e.currentTarget as HTMLInputElement).value)} /> <input type="time" value={inT} onInput={(e) => setInT((e.currentTarget as HTMLInputElement).value)} /></label>
      <label>Out <input type="date" value={outD} onInput={(e) => setOutD((e.currentTarget as HTMLInputElement).value)} /> <input type="time" value={outT} onInput={(e) => setOutT((e.currentTarget as HTMLInputElement).value)} /></label>
      <label>Type <select value={type} onChange={(e) => setType((e.currentTarget as HTMLSelectElement).value as 'Standard' | 'Event')}><option>Standard</option><option>Event</option></select></label>
      <input class="payroll__reason" placeholder="Reason (required), e.g. forgot to clock out; left at 5:30" value={reason} onInput={(e) => setReason((e.currentTarget as HTMLInputElement).value)} />
      <button type="button" class="msg-btn msg-btn--primary" disabled={!reason.trim() || !outT} onClick={async () => (await send({ action: 'fixShift', ...base, inDate: inD, inTime: inT, outDate: outD, outTime: outT, payType: type })) && onDone()}>Save fix</button>
      <button type="button" class="msg-btn msg-btn--ghost" disabled={!reason.trim()} onClick={async () => (await send({ action: 'voidShift', ...base })) && onDone()}>Void this shift</button>
      <button type="button" class="msg-btn msg-btn--ghost" onClick={onDone}>Cancel</button>
    </div>
  );
}

let payrollCache: PayrollAdminView | null = null;
/** Tests: forget the session copy. */
export function resetPayrollCacheForTests() {
  payrollCache = null;
}
/** v1.14.47 (CALAHR round 2, item 2): Office reads Pay & hours in the background a few seconds after it opens. */
export function prefetchPayroll(): void {
  const t = adminToken();
  if (!t || payrollCache) return;
  void api.getPayrollAdmin(null, t).then((v) => { payrollCache = v; }, () => undefined);
}

export function OfficePayroll() {
  // v1.14.47 (CALAHR round 2, item 2): the last Pay & hours read is shown at once when the tab is opened again this session.
  const [d, setD] = useState<PayrollAdminView | null>(() => payrollCache);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [fixing, setFixing] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [rateEdit, setRateEdit] = useState<Record<string, { std: string; ev: string }>>({});
  const [newName, setNewName] = useState('');
  const [newStd, setNewStd] = useState('');
  const [loading, setLoading] = useState(false);
  const load = async (month: string | null = null) => {
    const t = adminToken();
    if (!t) return setErr('Admin timed out. Close Admin and open it again.');
    setLoading(true);
    try {
      const view = await api.getPayrollAdmin(month, t);
      payrollCache = view;
      setD(view);
      setErr(null);
    } catch (e) {
      // v1.14.43 (CALAHR 23 Nov A): opening Pay & hours never says "Couldn't save" (nothing was being saved)
      setErr(e instanceof NetworkError ? "Couldn't reach the server. Try again." : e instanceof ApiError && e.message ? e.message : "Couldn't load Pay & hours. Try again.");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const send = async (input: PayrollAdminInput): Promise<boolean> => {
    const t = adminToken();
    if (!t) {
      setErr('Admin timed out. Close Admin and open it again.');
      return false;
    }
    try {
      const r = await api.payrollAdmin(input, t);
      setD(r);
      setErr(null);
      setOk('Saved.');
      setPin('');
      return true;
    } catch (e) {
      setOk(null);
      setErr(errText(e));
      setPin('');
      return false;
    }
  };
  // v1.14.47 (CALAHR round 2, item 1): a visible Retry button next to a load error; a grey spinner while it loads.
  const retry = <button type="button" class="btn-ghost office__retry" data-testid="payroll-retry" disabled={loading} onClick={() => void load(d?.month ?? null)}>{loading ? 'Trying again…' : 'Retry'}</button>;
  if (!d) return <div class="payroll-admin">{err ? <div class="office__error" role="alert">{err} {retry}</div> : <p class="pin-status" role="status"><span class="pin-spinner" aria-hidden="true" /> Loading Pay &amp; hours…</p>}</div>;
  const rateNames = d.rates.map((r) => r.name);
  return (
    <div class="payroll-admin" data-testid="office-payroll">
      <div class="chips" role="radiogroup" aria-label="Month">
        {d.months.slice(0, 5).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={d.month === m} class={`chip ${d.month === m ? 'chip--on' : ''}`} onClick={() => void load(m)}>{monthName(m)}</button>
        ))}
      </div>
      <p class="payroll__hint">Everyone's counted hours and pay for {monthName(d.month)}. Rounded to the nearest {d.roundMinutes} minutes{d.minShiftMinutes ? `; a shift under ${d.minShiftMinutes} minutes is paid as ${d.minShiftMinutes}` : ''}. <b>Record only:</b> nothing is exported, sent or paid from here. Shifts left open too long are not counted until you fix them.</p>
      {err && <div class="office__error" role="alert">{err} {retry}</div>}
      {ok && !err && <div class="apin__ok">{ok}</div>}
      <section class="apin__card">
        <header class="apin__head"><h3>Hours and pay</h3><span class="apin__src">{hm(d.totals.roundedMinutes)} h · {dollars(d.totals.payCents)}</span></header>
        <table class="payroll__table">
          <thead><tr><th>Coach</th><th>Paid as</th><th>Hours</th><th>Pay</th><th></th></tr></thead>
          <tbody>
            {d.coaches.map((c) => (
              <>
                <tr key={c.key} class={c.needsFix ? 'payroll__row--fix' : ''}>
                  <td><b>{c.label}</b><small> {displayTitle(c.title)}</small>{c.open && c.open.status === 'open' && <span class="apin__src"> clocked in</span>}{c.needsFix && <span class="apin__src apin__src--none"> needs a fix</span>}</td>
                  <td>
                    <select aria-label={`Pay name for ${c.label}`} value={c.payName ?? ''} disabled={!pin} onChange={(e) => void send({ action: 'setMap', coachKey: c.key, payName: (e.currentTarget as HTMLSelectElement).value || null, currentAdminPin: pin, month: d.month })}>
                      <option value="">— not set —</option>
                      {rateNames.map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </td>
                  <td>{hm(c.totals.roundedMinutes)}</td>
                  <td>{dollars(c.totals.payCents)}</td>
                  <td><button type="button" class="msg-btn msg-btn--ghost" onClick={() => setOpen(open === c.key ? null : c.key)}>{open === c.key ? 'Hide' : 'Shifts'}</button></td>
                </tr>
                {open === c.key && (
                  <tr key={`${c.key}-s`}>
                    <td colSpan={5}>
                      <ExportMapping coachKey={c.key} payName={c.payName} mapping={c.exportMapping} month={d.month} pin={pin} send={send} />
                      {c.shifts.length === 0 && <p class="payroll__hint">No shifts this month.</p>}
                      {c.shifts.map((s) => (
                        <div key={s.id} class={`payroll__shift ${s.status === 'needs_fix' || s.status === 'needs_review' ? 'payroll__row--fix' : ''}`}>
                          <span>{day(s.inAt)} · {t12(s.inAt)} – {s.outAt ? t12(s.outAt) : 'not clocked out'} · {s.payType}{s.source === 'admin' ? ' · added' : ''}{s.edited ? ' · fixed' : ''}</span>
                          <span>{s.counted ? `${hm(s.roundedMinutes)} · ${dollars(s.payCents)}` : s.status === 'open' ? 'in progress' : 'not counted'}</span>
                          {s.status !== 'voided' && <button type="button" class="msg-btn msg-btn--ghost" onClick={() => setFixing(fixing === s.id ? null : s.id)}>Fix</button>}
                          {fixing === s.id && <FixForm coachKey={c.key} s={s} month={d.month} send={send} onDone={() => setFixing(null)} />}
                        </div>
                      ))}
                      {adding === c.key ? (
                        <FixForm coachKey={c.key} s={{ id: 'new', inAt: new Date().toISOString(), outAt: null, payType: 'Standard', status: 'open', source: 'admin', minutes: 0, roundedMinutes: 0, hours: 0, rateCents: 0, payCents: 0, counted: false, edited: false }} month={d.month} send={(i) => send(i.action === 'fixShift' ? { ...i, action: 'addShift' } : i)} onDone={() => setAdding(null)} />
                      ) : (
                        <button type="button" class="msg-btn msg-btn--ghost" onClick={() => setAdding(c.key)}>Add a missing shift</button>
                      )}
                    </td>
                  </tr>
                )}
              </>
            ))}
          </tbody>
        </table>
      </section>
      <section class="apin__card">
        <header class="apin__head"><h3>Hourly rates</h3><span class="apin__src">Only you see these</span></header>
        <p class="payroll__hint">To change a rate or who is paid as whom, type your Admin PIN first. Pay type Event uses the events rate (if there is one); Standard and Friday Night Fun use the standard rate. A change applies to shifts started after it.</p>
        <div class="apin__row"><input type="password" inputMode="numeric" autoComplete="current-password" aria-label="Your current Admin PIN" placeholder="Your Admin PIN" value={pin} onInput={(e) => setPin(digits((e.currentTarget as HTMLInputElement).value))} /></div>
        <table class="payroll__table">
          <thead><tr><th>Pay name</th><th>Standard $/hr</th><th>Events $/hr</th><th></th></tr></thead>
          <tbody>
            {d.rates.map((r) => {
              const e = rateEdit[r.name] ?? { std: r.standardCents != null ? (r.standardCents / 100).toFixed(2) : '', ev: r.eventsCents != null ? (r.eventsCents / 100).toFixed(2) : '' };
              const set = (v: Partial<{ std: string; ev: string }>) => setRateEdit({ ...rateEdit, [r.name]: { ...e, ...v } });
              return (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  <td><input inputMode="decimal" aria-label={`${r.name} standard rate`} placeholder={r.standardCents == null ? 'no rate' : undefined} value={e.std} onInput={(x) => set({ std: (x.currentTarget as HTMLInputElement).value })} /></td>
                  <td><input inputMode="decimal" aria-label={`${r.name} events rate`} placeholder="none" value={e.ev} onInput={(x) => set({ ev: (x.currentTarget as HTMLInputElement).value })} /></td>
                  <td><button type="button" class="msg-btn" disabled={!pin} onClick={async () => (await send({ action: 'saveRate', name: r.name, standard: e.std, events: e.ev, currentAdminPin: pin, month: d.month })) && setRateEdit({})}>Save</button></td>
                </tr>
              );
            })}
            <tr>
              <td><input aria-label="New pay name" placeholder="New pay name" value={newName} onInput={(x) => setNewName((x.currentTarget as HTMLInputElement).value)} /></td>
              <td colSpan={2}><input inputMode="decimal" aria-label="New pay name standard rate" placeholder="Standard $/hr" value={newStd} onInput={(x) => setNewStd((x.currentTarget as HTMLInputElement).value)} /></td>
              <td><button type="button" class="msg-btn" disabled={!pin || !newName.trim() || !newStd.trim()} onClick={async () => (await send({ action: 'saveRate', name: newName.trim(), standard: newStd, events: '', currentAdminPin: pin, month: d.month })) && (setNewName(''), setNewStd(''))}>Add</button></td>
            </tr>
          </tbody>
        </table>
      </section>
      {d.audit.length > 0 && (
        <section class="apin__card"><header class="apin__head"><h3>Recent changes</h3></header>{d.audit.map((a) => <div key={a.at + a.what} class="payroll__hint">{new Date(a.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: STUDIO_TZ })} · {a.what}</div>)}</section>
      )}
      <TimeOffCard />
      <ContractorPaperworkCard />
    </div>
  );
}

/** The payroll export name stays on the server and is independent of the hourly-rate label. */
function ExportMapping({ coachKey, payName, mapping, month, pin, send }: { coachKey: string; payName: string | null; mapping?: { name: string; email: string } | null; month: string; pin: string; send: (input: PayrollAdminInput) => Promise<boolean> }) {
  const [name, setName] = useState(mapping?.name || '');
  const [email, setEmail] = useState(mapping?.email || '');
  return <div class="clock-export-map">
    <label>Exact payroll export name (including suffix)<input value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
    <label>Payroll email<input type="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} /></label>
    <button type="button" class="msg-btn" disabled={!pin || !payName || !name || !email} onClick={() => void send({ action: 'setMap', coachKey, payName, exportName: name, email, currentAdminPin: pin, month })}>Save payroll mapping</button>
    <p>Sync stays off until Gabe authorizes a test row. Edited rows already sent require a manual Payroll_Adjustments entry.</p>
  </div>;
}

/** v1.14.121 (MIMA_CONTRACTOR_APP): who still has contractor paperwork to do (their own ticks). Read only; hidden when the flag
 *  is off (the server answers 404). No documents, tax numbers or bank details are kept anywhere. */
export function ContractorPaperworkCard() {
  const [d, setD] = useState<ContractorPaperworkAll | null>(null);
  const [off, setOff] = useState(false);
  useEffect(() => {
    const t = adminToken();
    if (!t) return;
    api.getContractorPaperworkAll(t).then(setD, (e) => { if (e instanceof ApiError && e.status === 404) setOff(true); });
  }, []);
  if (off || !d) return null;
  return (
    <section class="apin__card paperwork-admin" data-testid="paperwork-admin">
      <header class="apin__head"><h3>Contractor paperwork</h3><span class="apin__src">{d.people.filter((p) => p.missing.length === 0).length} of {d.people.length} done</span></header>
      <table class="payroll__table">
        <thead><tr><th>Coach</th>{d.items.map((i) => <th key={i.key}>{i.label}</th>)}</tr></thead>
        <tbody>
          {d.people.map((p) => (
            <tr key={p.key}>
              <td><b>{p.label}</b></td>
              {d.items.map((i) => <td key={i.key} class={p.done[i.key] ? 'pw-yes' : 'pw-no'}>{p.done[i.key] ? `✓ ${p.done[i.key].at}` : 'Not yet'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p class="payroll__hint">Each coach ticks their own list in My hours › Paperwork. Ticks only: collect the actual forms in person.</p>
    </section>
  );
}

/** v1.14.126 (MIMA_CONTRACTOR_APP): everyone's upcoming time off (written notes from My hours › Time off). Read only. */
export function TimeOffCard() {
  const [d, setD] = useState<TimeOffAll | null>(null);
  const [off, setOff] = useState(false);
  useEffect(() => {
    const t = adminToken();
    if (!t) return;
    api.getTimeOffAll(t).then(setD, (e) => { if (e instanceof ApiError && e.status === 404) setOff(true); });
  }, []);
  if (off || !d) return null;
  const fmt = (x: string) => new Date(`${x}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  return (
    <section class="apin__card" data-testid="timeoff-admin">
      <header class="apin__head"><h3>Time off coming up</h3><span class="apin__src">{d.items.length || 'none'}</span></header>
      {d.items.length === 0 ? <p class="payroll__hint">Nobody has asked for time off.</p> : (
        <table class="payroll__table">
          <thead><tr><th>Coach</th><th>Dates</th><th>Note</th></tr></thead>
          <tbody>{d.items.map((x) => <tr key={x.coachKey + x.id}><td><b>{x.label}</b></td><td>{x.from === x.to ? fmt(x.from) : `${fmt(x.from)} – ${fmt(x.to)}`}</td><td>{x.note || '—'}</td></tr>)}</tbody>
        </table>
      )}
      <p class="payroll__hint">Coaches write these in My hours › Time off. A note only: plan cover with them directly.</p>
    </section>
  );
}
