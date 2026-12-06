import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { api, ApiError, type ReviewerSession } from '../api';
import { PinPad } from '../ui/PinPad';
import { lockoutMessage } from '../api/lockout';
import { AdminRequestError, requestAdmin, type AdminSession } from './api';
import type { AdminAccess } from './types';
import { onBack } from '../platform/backNav';

export function AdminGate({ coachToken, reviewer, expiresAt, onClose, children }: {
  coachToken: string;
  reviewer: ReviewerSession | null;
  expiresAt: number;
  onClose: () => void;
  children: (session: AdminSession) => ComponentChildren;
}) {
  const [personal, setPersonal] = useState<ReviewerSession | null>(null);
  const [key, setKey] = useState('');
  const [checked, setChecked] = useState<{ access: AdminAccess; coachToken: string; personalToken?: string }>();
  const [status, setStatus] = useState<'loading' | 'failed' | 'denied'>('loading');
  const dialog = useRef<HTMLDivElement>(null);
  const exit = useRef(onClose);
  exit.current = onClose;
  const candidate = personal ?? reviewer;
  const personalToken = candidate?.token;
  const access = checked?.coachToken === coachToken && checked.personalToken === personalToken ? checked.access : undefined;
  const authorized = !!candidate && !!access?.authorized;
  const closeAt = Math.min(expiresAt, authorized ? candidate.expiresAt : Infinity);
  const authorizedNow = useRef(authorized);
  authorizedNow.current = authorized;
  // v1.14.27 (Gabe item 3): browser Back on the Admin sign-in goes back to Attendance (signed in, nothing lost). Once signed in,
  // the Admin board's own Back handler steps back through its screens first.
  useEffect(() => onBack(() => {
    if (authorizedNow.current) return false;
    if (key) setKey('');
    else exit.current();
  }), [key]);

  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    void requestAdmin<AdminAccess>('access', { coachToken, personalToken }, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setChecked({ access: result, coachToken, personalToken });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      setChecked(undefined);
      setStatus(error instanceof AdminRequestError && [401, 403, 404].includes(error.status) ? 'denied' : 'failed');
    });
    return () => controller.abort();
  }, [coachToken, personalToken]);

  useEffect(() => {
    const checkExpiry = () => { if (Date.now() >= closeAt) exit.current(); };
    const timer = window.setTimeout(checkExpiry, Math.max(0, closeAt - Date.now()));
    document.addEventListener('visibilitychange', checkExpiry);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkExpiry);
    };
  }, [closeAt]);

  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') exit.current();
      if (event.key !== 'Tab') return;
      const nodes = Array.from(dialog.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]',
      ) ?? []).filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
      if (!nodes?.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const focused = document.activeElement;
      if (!dialog.current?.contains(focused) || (event.shiftKey && (focused === first || focused === dialog.current)) ||
          (!event.shiftKey && focused === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
      else document.querySelector<HTMLElement>('[data-testid=coach-menu]')?.focus();
    };
  }, []);

  const selected = access?.coaches.find((coach) => coach.key === key);
  return (
    <div class="mima-admin-overlay" role="dialog" aria-modal="true" aria-label="MiMA Admin" ref={dialog} tabIndex={-1}>
      {authorized ? children({ coachToken, personalToken }) : selected ? (
        <div class="mima-admin-signin">
          <PinPad alpha title={`${selected.first}: your coach PIN`} onCancel={() => setKey('')}
            onSubmit={async (pin) => {
              try {
                const result = await api.reviewerAuth(selected.key, pin);
                const verified = await requestAdmin<AdminAccess>('access', { coachToken, personalToken: result.token });
                if (!verified.authorized) return { ok: false, message: 'Admin is limited to Gabe and Renee.' };
                setChecked({ access: verified, coachToken, personalToken: result.token });
                setPersonal(result);
                dialog.current?.focus();
                return { ok: true };
              } catch (error) {
                if (error instanceof ApiError && error.status === 429) return { ok: false, message: lockoutMessage(error) };
                if (error instanceof ApiError && error.status === 401) return { ok: false, message: 'That PIN is incorrect.' };
                return { ok: false, message: 'Could not verify Admin access. Try again.' };
              }
            }}
          />
        </div>
      ) : !access && status === 'loading' ? (
        // v1.14.47 (CALAHR round 2, item 4): a grey spinner overlay while Office checks access, styled inline so it never shows as
        // bare text over the attendance page before the Office stylesheet has loaded.
        <div class="mima-admin-checking-overlay" role="status" aria-live="polite"
          style={{ position: 'fixed', inset: 0, zIndex: 111, display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'rgba(52, 64, 84, 0.45)' }}>
          <p class="pin-status" style={{ margin: 0, padding: '18px 22px', borderRadius: '14px', background: '#f2f4f7', color: '#475467',
            display: 'flex', alignItems: 'center', gap: '10px', boxShadow: '0 8px 24px rgba(16, 24, 40, 0.18)' }}>
            <span class="pin-spinner" aria-hidden="true" /> Checking Admin access…
          </p>
        </div>
      ) : (
        <section class="mima-admin-signin mima-admin-panel">
          <h1>MiMA Admin</h1>
          {access?.coaches.length ? <p>Choose your name and enter your personal coach PIN.</p>
            : <p role="alert">{status === 'failed' ? 'Could not check Admin access. Try reopening Admin.' : 'Admin is limited to Gabe and Renee.'}</p>}
          <div class="mima-admin-actions">
            {access?.coaches.map((coach) => <button key={coach.key} onClick={() => setKey(coach.key)}>{coach.first}</button>)}
            <button onClick={onClose}>Back to Attendance</button>
          </div>
        </section>
      )}
    </div>
  );
}
