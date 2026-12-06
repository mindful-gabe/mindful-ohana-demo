// v1.12.x (Gabe t267u, 18 Nov 2026 5:16 PM HST): "every coach should have their own pin". Office > PINs > Coach PINs.
// The head coach adds a coach (first name, role, optional Students/Staff record id) and sets or resets their personal
// 4-digit PIN. PINs are never shown; the server stores them scrambled (hashed) and asks for the Admin PIN on every change.
// A personal PIN signs parent texts, purchases and app feedback with that coach's name.
import { displayTitle } from '../config/studio';
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, NetworkError, type CoachPinEntry, type CoachPinsStatus } from '../api';

// v1.14.37 (Gabe 5:17 PM): personal PINs are numbers only
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 4);
const keyFrom = (first: string) => first.toLowerCase().replace(/[^a-z]/g, '').slice(0, 20);
// v1.14.36 (item 8): the shared Admin-session helper (Admin elevation, or Office unlocked inside Admin)
import { adminToken } from '../state/adminSession';
const TIMED_OUT = 'Admin timed out. Close Admin and open it again.';

function CoachForm({ c, titles, onSaved, onCancel }: { c: CoachPinEntry | null; titles: string[]; onSaved: (s: CoachPinsStatus, msg: string) => void; onCancel: () => void }) {
  const [first, setFirst] = useState(c?.first ?? '');
  const [title, setTitle] = useState(c?.title ?? 'Coach');
  const [staffId, setStaffId] = useState(c?.staffId ?? '');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [cur, setCur] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (action: 'save' | 'disable' | 'reset') => {
    setErr(null);
    const t = adminToken();
    if (!t) return setErr(TIMED_OUT);
    if (!cur) return setErr('Type your Admin PIN (or your own PIN) to confirm.');
    if (action === 'reset' && (a.length !== 4 || a !== b)) return setErr('Type a temporary 4-number PIN twice in the New PIN boxes. They choose their own at their next sign-in.');
    const key = c?.key ?? keyFrom(first);
    setBusy(true);
    try {
      const s = await api.changeCoachPin(
        action === 'disable' ? { action, key, currentAdminPin: cur } : action === 'reset' ? { action, key, newPin: a, confirmPin: b, currentAdminPin: cur } : { action, key, first: first.trim(), title, staffId: staffId.trim() || null, ...(a || b ? { newPin: a, confirmPin: b } : {}), currentAdminPin: cur },
        t,
      );
      onSaved(s, action === 'reset'
        ? `${c?.first ?? first}'s PIN is reset to the temporary PIN you typed. They choose a new PIN at their next sign-in.`
        : action === 'disable' ? `${c?.first ?? first} can no longer use a personal PIN.` : a ? `${first.trim()}'s personal PIN is set.` : `${first.trim()} saved.`);
    } catch (e) {
      setErr(e instanceof NetworkError ? "Couldn't reach the server. Nothing changed." : e instanceof ApiError ? e.message : "Couldn't save. Nothing changed.");
    } finally {
      setA('');
      setB('');
      setCur('');
      setBusy(false);
    }
  };
  return (
    <div class="apin__form">
      <div class="apin__row">
        <input aria-label="First name" placeholder="First name" value={first} maxLength={30} disabled={!!c} onInput={(e) => setFirst((e.currentTarget as HTMLInputElement).value)} />
        <select aria-label="Role" value={title} onChange={(e) => setTitle((e.currentTarget as HTMLSelectElement).value)}>
          {titles.map((t) => (
            <option key={t} value={t}>
              {displayTitle(t)}
            </option>
          ))}
        </select>
        <input aria-label="Students or Staff record id (optional)" placeholder="Airtable record id (optional)" value={staffId} maxLength={17} onInput={(e) => setStaffId((e.currentTarget as HTMLInputElement).value.trim())} />
      </div>
      <div class="apin__row">
        <input type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" aria-label="New personal PIN" placeholder={c ? 'New 4-number PIN (blank = keep)' : 'New 4-number PIN'} value={a} onInput={(e) => setA(digits((e.currentTarget as HTMLInputElement).value))} />
        <input type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]*" aria-label="New personal PIN again" placeholder="New PIN again" value={b} onInput={(e) => setB(digits((e.currentTarget as HTMLInputElement).value))} />
        <input type="password" inputMode="numeric" autoComplete="current-password" aria-label="Your current Admin PIN" placeholder="Admin PIN or your own PIN" value={cur} onInput={(e) => setCur((e.currentTarget as HTMLInputElement).value.replace(/\D/g, '').slice(0, 8))} />
      </div>
      <div class="apin__row">
        <button class="msg-btn msg-btn--primary" disabled={busy || !first.trim()} onClick={() => void run('save')}>
          {busy ? 'Saving…' : c ? 'Save' : 'Add coach'}
        </button>
        {c && (
          // v1.14.34 (Gabe item 7): back to the starting PIN; the coach must choose a new one at next sign-in. Never shows the PIN.
          <button class="msg-btn" data-testid="reset-coach-pin" disabled={busy} onClick={() => void run('reset')}>
            Reset (temporary PIN, they choose a new one)
          </button>
        )}
        {c && (
          <button class="msg-btn msg-btn--ghost" disabled={busy} onClick={() => void run('disable')}>
            Turn off this coach's PIN
          </button>
        )}
        <button class="msg-btn msg-btn--ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
      {err && <div class="office__error">{err}</div>}
    </div>
  );
}

export function CoachPinsSection() {
  const [d, setD] = useState<CoachPinsStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<string | 'new' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    const t = adminToken();
    if (!t) return setErr(TIMED_OUT);
    api.getCoachPins(t).then(setD, (e) => setErr(e instanceof ApiError ? e.message : "Couldn't load coach PINs."));
  }, []);
  const saved = (s: CoachPinsStatus, m: string) => {
    setD(s);
    setEdit(null);
    setMsg(m);
  };
  return (
    <section class="apin__card" aria-label="Coach PINs">
      <header class="apin__head">
        <h3>Coach PINs (personal)</h3>
        {d && edit === null && (
          <button class="msg-btn" onClick={() => (setMsg(null), setEdit('new'))}>
            Add coach
          </button>
        )}
      </header>
      <p class="apin__rule">
        Each coach's own 4-number PIN (numbers only). "Save" with a new PIN sets it. "Reset" sets the temporary 4-number PIN you type, and they must choose a new one at their next sign-in. Needed to send parent texts, charge a family and send app feedback, so it's clear who did it. The shared coach PIN still opens Coach mode. 5 wrong tries in 5 minutes lock the iPad out for 2 minutes.
      </p>
      {err && <div class="office__error">{err}</div>}
      {d && (
        <ul class="apin__coaches">
          {d.coaches.length === 0 && <li class="office__empty">No coaches yet. Add yourself first.</li>}
          {d.coaches.map((c) => (
            <li key={c.key}>
              <div class="apin__coach">
                <b>{displayTitle(c.title)} {c.first}</b>
                <span class={`apin__src apin__src--${c.source}`}>{c.source === 'app' ? 'Set here' : 'Setup value'}</span>
                {c.mustChange && <span class="apin__src apin__src--reset">Reset: must choose a new PIN at next sign-in</span>}
                {c.staffId && <span class="apin__staff">{c.staffId}</span>}
                {edit !== c.key && (
                  <button class="msg-btn msg-btn--ghost" onClick={() => (setMsg(null), setEdit(c.key))}>
                    Change
                  </button>
                )}
              </div>
              {edit === c.key && <CoachForm c={c} titles={d.titles} onSaved={saved} onCancel={() => setEdit(null)} />}
            </li>
          ))}
        </ul>
      )}
      {d && edit === 'new' && <CoachForm c={null} titles={d.titles} onSaved={saved} onCancel={() => setEdit(null)} />}
      {msg && <div class="apin__ok">{msg}</div>}
    </section>
  );
}
