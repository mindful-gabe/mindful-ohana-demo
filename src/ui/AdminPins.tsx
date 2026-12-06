// v1.10.10 (Gabe t259u): Office > Passwords & PINs. The head coach changes the studio passcode, coach PIN and Admin
// PIN here (no bot editing server settings). Every change asks for the current Admin PIN again.
import { useEffect, useState } from 'preact/hooks';
import type { AdminPinInfo } from '../api';
import { adminPinsData, adminPinsError, adminPinsLoading, adminPinsSaving, loadAdminPins, saveAdminPin } from '../state/adminPins';
import { STUDIO_TZ } from '../domain/dates';
import { CoachPinsSection } from './AdminCoachPins';

const when = (ms: number | null) =>
  ms ? new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: STUDIO_TZ }) + (STUDIO_TZ === 'Pacific/Honolulu' ? ' HST' : '') : '';
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 8);

function PinCard({ p }: { p: AdminPinInfo }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [cur, setCur] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const busy = adminPinsSaving.value === p.target;
  const clear = () => {
    setA('');
    setB('');
    setCur('');
  };
  const submit = async (action: 'set' | 'reset') => {
    setMsg(null);
    if (action === 'set' && (a.length < p.rules.min || a.length > p.rules.max)) return setMsg({ ok: false, text: `Use ${p.rules.min}–${p.rules.max} digits.` });
    if (action === 'set' && a !== b) return setMsg({ ok: false, text: "The two new PINs don't match." });
    if (!cur) return setMsg({ ok: false, text: 'Type your current Admin PIN to confirm.' });
    const r = await saveAdminPin({ action, target: p.target, currentAdminPin: cur, ...(action === 'set' ? { newPin: a, confirmPin: b } : {}) });
    clear();
    setMsg({ ok: r.ok, text: r.message });
  };
  return (
    <section class="apin__card" aria-label={p.label}>
      <header class="apin__head">
        <h3>{p.label}</h3>
        <span class={`apin__src apin__src--${p.source}`}>{p.source === 'app' ? `Changed here ${when(p.changedAt)}` : p.source === 'setup' ? 'Setup value' : 'Not set'}</span>
      </header>
      <p class="apin__rule">
        {p.rules.min === p.rules.max ? p.rules.min : `${p.rules.min}–${p.rules.max}`} digits.
        {p.target === 'studio' && ' iPads that are already unlocked stay unlocked until midnight; the new passcode is needed after that.'}
        {p.target === 'coach' && ' Coach mode sessions last 10 minutes, so the new PIN is needed the next time a coach unlocks.'}
        {p.target === 'admin' && ' Opens Admin settings (this screen). Keep it different from the studio passcode.'}
      </p>
      <div class="apin__row">
        <input type="password" inputMode="numeric" autoComplete="new-password" aria-label={`New ${p.label}`} placeholder="New PIN" value={a} onInput={(e) => setA(digits((e.currentTarget as HTMLInputElement).value))} />
        <input type="password" inputMode="numeric" autoComplete="new-password" aria-label={`New ${p.label} again`} placeholder="New PIN again" value={b} onInput={(e) => setB(digits((e.currentTarget as HTMLInputElement).value))} />
        <input type="password" inputMode="numeric" autoComplete="current-password" aria-label="Your current Admin PIN" placeholder="Your Admin PIN" value={cur} onInput={(e) => setCur(digits((e.currentTarget as HTMLInputElement).value))} />
        <button class="msg-btn" disabled={busy} onClick={() => void submit('set')}>
          {busy ? 'Saving…' : 'Change'}
        </button>
        {p.source === 'app' && (
          <button class="msg-btn msg-btn--ghost" disabled={busy} onClick={() => void submit('reset')}>
            Reset to setup value
          </button>
        )}
      </div>
      {msg && <div class={msg.ok ? 'apin__ok' : 'office__error'}>{msg.text}</div>}
    </section>
  );
}

export function OfficeAdminPins() {
  useEffect(() => {
    void loadAdminPins();
  }, []);
  const d = adminPinsData.value;
  return (
    <div class="apin">
      <div class="mem__top">
        <h2 class="apin__title">Passwords &amp; PINs</h2>
        <button class="msg-btn msg-btn--ghost" disabled={adminPinsLoading.value} onClick={() => void loadAdminPins(true)}>
          {adminPinsLoading.value ? 'Loading…' : 'Reload'}
        </button>
      </div>
      <p class="office__hint">
        <b>Head coach only.</b> PINs are never shown, only changed. They are stored scrambled (hashed) on the server, never in Airtable or on the
        iPad. Every change asks for your Admin PIN again and is logged below. 5 wrong PINs from one iPad in 5 minutes lock it out for 2 minutes.
      </p>
      {adminPinsError.value && <div class="office__error">{adminPinsError.value}</div>}
      {!d && adminPinsLoading.value && <p class="pin-status" role="status"><span class="pin-spinner" aria-hidden="true" /> Loading PIN settings…</p>}
      {d && d.pins.map((p) => <PinCard key={p.target} p={p} />)}
      {d && <CoachPinsSection />}
      {d && (
        <section class="apin__card" aria-label="Change log">
          <h3>Change log</h3>
          {d.audit.length === 0 ? (
            <p class="office__empty">No PIN changes made here yet.</p>
          ) : (
            <ul class="apin__log">
              {d.audit.map((x, i) => (
                <li key={i}>
                  {when(x.at)} · {x.action === 'reset' ? 'Reset' : 'Changed'} {d.pins.find((p) => p.target === x.target)?.label ?? x.target} · by {x.by === 'admin' ? 'Admin' : x.by} · device {x.ip}
                  {x.warnings.length > 0 && ' · same as another PIN'}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
