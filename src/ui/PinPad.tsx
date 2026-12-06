import { useEffect, useRef, useState } from 'preact/hooks';

import { gymConfig } from '../config/gymConfig';

/** All PINs are 4 digits; the length comes from the gym's PIN policy. */
export const PIN_LENGTH = gymConfig.pinPolicy.length;
/**
 * v1.14.37 (Gabe 22 Nov 5:17 PM): "I want the pins to just be numbers". Every PIN is digits only, so the letters keyboard,
 * the ABC keypad and the "Use letters" switch are off everywhere (the `alpha` / `keypad` / `lettersFirst` props are ignored).
 */
export const LETTER_PINS = false;

function bindVisualViewport() {
  const apply = () => {
    const h = window.visualViewport?.height ?? window.innerHeight;
    document.documentElement.style.setProperty('--app-vvh', `${Math.round(h)}px`);
  };
  apply();
  window.visualViewport?.addEventListener('resize', apply);
  window.visualViewport?.addEventListener('scroll', apply);
  window.addEventListener('resize', apply);
  return () => {
    window.visualViewport?.removeEventListener('resize', apply);
    window.visualViewport?.removeEventListener('scroll', apply);
    window.removeEventListener('resize', apply);
  };
}

/** Cancel the default so pressing a key can never start a text selection (the click still fires). */
const noSelect = (e: MouseEvent) => e.preventDefault();
const noMenu = (e: Event) => e.preventDefault();

export function PinPad({
  title,
  lede,
  onSubmit,
  onCancel,
  top,
  middle,
  length = PIN_LENGTH,
  dotCount = length,
  confirmLabel,
  checkingLabel = 'Checking…',
  dock = false,
  alpha: alphaProp = false,
  keypad: keypadProp = false,
  lettersFirst = false,
  maxLength,
}: {
  title: string;
  lede?: string;
  length?: number;
  /** Initial dots for a variable-length passcode whose usual length differs from its minimum. */
  dotCount?: number;
  onSubmit: (pin: string) => Promise<{ ok: boolean; message?: string }>;
  onCancel?: () => void;
  top?: preact.ComponentChildren;
  /** Shown between the lede and the PIN dots (e.g. the clock-in time control). */
  middle?: preact.ComponentChildren;
  /** A clear confirm control (e.g. "Clock in") so the sheet works when the PIN keys are awkward to reach. */
  confirmLabel?: string;
  checkingLabel?: string;
  /** Dock the PIN pad and confirm button at the bottom of the visible viewport so they stay reachable. */
  dock?: boolean;
  /** v1.13.2 (Gabe t300u): personal PINs can be letters (first 4 letters of the first name). Shows a text keyboard, with a switch to the number pad. */
  alpha?: boolean;
  /**
   * v1.14.25 (Gabe 22 Nov: "add a letters/ABC keyboard toggle to the keypad"): open on the on-screen keypad (not the
   * system keyboard) with an ABC key that swaps the digits for letters A-Z, and 123 to come back. For letter-or-digit PINs.
   */
  keypad?: boolean;
  /** v1.14.27 (Gabe item 2): with `keypad`, open on the A-Z letters (coach passcodes are the first 4 letters of the name). */
  lettersFirst?: boolean;
  /**
   * v1.14.38 (review R2): a PIN that may be longer than `length` (the shared studio / coach / Admin PINs are 4 to 8 digits; an Admin
   * PIN set in the app is 6 to 8). Up to maxLength digits, no submit at `length`: the coach taps OK (or Enter).
   */
  maxLength?: number;
}) {
  const variable = typeof maxLength === 'number' && maxLength > length;
  const most = variable ? (maxLength as number) : length;
  if (variable && !confirmLabel) confirmLabel = 'OK';
  const alpha = LETTER_PINS && alphaProp;
  const keypad = LETTER_PINS && keypadProp;
  const [textMode, setTextMode] = useState(alpha && !keypad);
  const [abc, setAbc] = useState(keypad && lettersFirst);
  const [typed, setTyped] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const docked = dock || (!!confirmLabel && !variable); // v1.14.38: the OK of a variable-length pad stays in place
  const pinRef = useRef('');
  pinRef.current = pin;

  const submit = async (p: string) => {
    setBusy(true);
    const res = await onSubmit(p);
    setBusy(false);
    if (!res.ok) {
      setError(res.message ?? 'That PIN is not right.');
      setShake(true);
      setTimeout(() => setShake(false), 400);
      pinRef.current = '';
      setPin('');
    }
  };

  const press = (d: string) => {
    if (busy) return;
    setError(null);
    const next = (pinRef.current + d).slice(0, most);
    pinRef.current = next;
    setPin(next);
    if (!variable && next.length === length) void submit(next);
  };
  const back = () => {
    if (busy) return;
    const next = pinRef.current.slice(0, -1);
    pinRef.current = next;
    setPin(next);
  };

  const confirm = () => {
    if (busy) return;
    if (variable ? pinRef.current.length < length : pinRef.current.length !== length) {
      setError(variable ? `Enter your PIN first (${length} to ${most} digits).` : `Enter your ${length}-digit PIN first.`);
      setShake(true);
      setTimeout(() => setShake(false), 400);
      return;
    }
    void submit(pinRef.current);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Typing in a field on the sheet (the time control) is not PIN entry.
      if (e.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      if (textMode) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (keypad && /^[a-z]$/i.test(e.key)) press(e.key.toLowerCase());
      else if (e.key === 'Backspace') back();
      else if (e.key === 'Enter' && confirmLabel) confirm();
      else if (e.key === 'Escape' && onCancel) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => (docked ? bindVisualViewport() : undefined), [docked]);

  const submitTyped = () => {
    if (busy) return;
    const v = typed.trim();
    if (v.length < 4) {
      setError('Type your PIN first (at least 4 letters or digits).');
      setShake(true);
      setTimeout(() => setShake(false), 400);
      return;
    }
    void submit(v).then(() => setTyped(''));
  };
  const textEntry = (
    <>
      <input
        class="pin-text"
        type="password"
        inputMode="text"
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellcheck={false}
        maxLength={8}
        autoFocus
        aria-label="PIN (letters or digits)"
        placeholder="Type your PIN"
        value={typed}
        onInput={(e) => {
          setError(null);
          setTyped((e.currentTarget as HTMLInputElement).value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submitTyped();
        }}
        style="width:100%;font-size:22px;padding:12px;text-align:center;letter-spacing:4px;border:2px solid #ccd;border-radius:12px;margin:10px 0"
      />
      {/* v1.14.43 (CALAHR 23 Nov C): checking is a neutral spinner, never the red error line */}
      <div class={busy ? 'pin-error pin-error--busy' : 'pin-error'} role={busy ? 'status' : 'alert'}>
        {busy ? <><span class="pin-spinner" aria-hidden="true" />{checkingLabel}</> : error}
      </div>
      <button type="button" class="btn btn--dark pinpad__confirm" disabled={busy} onClick={submitTyped}>
        Continue
      </button>
      <div class="pin-keys" style="grid-template-columns:1fr 1fr">
        <button type="button" class="pin-key pin-key--quiet" onClick={() => { setTextMode(false); setError(null); }}>
          <span class="pin-key__digit">Number pad</span>
        </button>
        {onCancel ? (
          <button type="button" class="pin-key pin-key--quiet" onClick={onCancel}>
            <span class="pin-key__digit">Cancel</span>
          </button>
        ) : (
          <span />
        )}
      </div>
    </>
  );

  const keysAndConfirm = textMode ? textEntry : (
    <>
      <div class={`pin-dots ${shake ? 'pin-dots--shake' : ''}`} aria-label={variable ? `${pin.length} digits` : `${pin.length} of ${length} digits`}>
        {Array.from({ length: variable ? Math.max(dotCount, pin.length) : length }, (_, i) => (
          <i key={i} class={i < pin.length ? 'on' : ''} />
        ))}
      </div>
      {/* v1.14.43 (CALAHR 23 Nov C): checking is a neutral spinner, never the red error line */}
      <div class={busy ? 'pin-error pin-error--busy' : 'pin-error'} role={busy ? 'status' : 'alert'}>
        {busy ? <><span class="pin-spinner" aria-hidden="true" />{checkingLabel}</> : error}
      </div>
      {/* v1.12.0 (Gabe t266u): real buttons. A tap never selects the digit like text (copy/paste), no long-press callout,
          no blue flash, no double-tap zoom (CSS in v1120.css, -webkit- prefixes for old Safari 12). The digit is a
          non-selectable span; mousedown is cancelled so a drag can't start a text selection. */}
      {keypad && abc ? (
        <div class="pin-keys pin-keys--abc" onContextMenu={noMenu}>
          {'abcdefghijklmnopqrstuvwxyz'.split('').map((d) => (
            <button key={d} type="button" class="pin-key pin-key--letter" onMouseDown={noSelect} onClick={() => press(d)} aria-label={d.toUpperCase()}>
              <span class="pin-key__digit" aria-hidden="true">{d.toUpperCase()}</span>
            </button>
          ))}
          <button type="button" class="pin-key pin-key--quiet pin-key--abc" onMouseDown={noSelect} onClick={() => setAbc(false)} aria-label="Numbers">
            <span class="pin-key__digit" aria-hidden="true">123</span>
          </button>
          <button type="button" class="pin-key pin-key--quiet" onMouseDown={noSelect} onClick={back} aria-label="Delete">
            <span class="pin-key__digit" aria-hidden="true">Del</span>
          </button>
        </div>
      ) : (
      <div class="pin-keys" onContextMenu={noMenu}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} type="button" class="pin-key" onMouseDown={noSelect} onClick={() => press(d)} aria-label={d}>
            <span class="pin-key__digit" aria-hidden="true">{d}</span>
          </button>
        ))}
        {onCancel ? (
          <button type="button" class="pin-key pin-key--quiet" onMouseDown={noSelect} onClick={onCancel} aria-label="Cancel">
            <span class="pin-key__digit" aria-hidden="true">Cancel</span>
          </button>
        ) : (
          <span />
        )}
        <button type="button" class="pin-key" onMouseDown={noSelect} onClick={() => press('0')} aria-label="0">
          <span class="pin-key__digit" aria-hidden="true">0</span>
        </button>
        <button type="button" class="pin-key pin-key--quiet" onMouseDown={noSelect} onClick={back} aria-label="Delete">
          <span class="pin-key__digit" aria-hidden="true">Delete</span>
        </button>
      </div>
      )}
      {keypad && !abc && (
        <button type="button" class="msg-btn msg-btn--ghost pin-abc-toggle" onClick={() => { setAbc(true); setError(null); }} aria-label="Letters (ABC)">
          ABC · letters
        </button>
      )}
      {keypad && onCancel && abc && (
        <button type="button" class="msg-btn msg-btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      )}
      {alpha && !keypad && (
        <button type="button" class="msg-btn msg-btn--ghost" onClick={() => { setTextMode(true); setError(null); }}>
          Use letters (keyboard)
        </button>
      )}
      {confirmLabel && (
        <button type="button" class="btn btn--dark pinpad__confirm" disabled={busy} onClick={confirm}>
          {confirmLabel}
        </button>
      )}
    </>
  );

  return (
    <div class={`sheet pinpad ${docked ? 'pinpad--docked' : ''}`} role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()} onContextMenu={noMenu}>
      {docked ? (
        <>
          <div class="pinpad__scroll">
            {top}
            <h2>{title}</h2>
            {lede && <p>{lede}</p>}
            {middle}
          </div>
          <div class="pinpad__dock">{keysAndConfirm}</div>
        </>
      ) : (
        <>
          {top}
          <h2>{title}</h2>
          {lede && <p>{lede}</p>}
          {middle}
          {keysAndConfirm}
        </>
      )}
    </div>
  );
}
