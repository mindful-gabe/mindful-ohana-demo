import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, NetworkError } from '../api';
import { lockoutMessage } from '../api/lockout';
import { adminAllowed, signedInCoachKey } from '../state/adminAccess';
import { officeAdminSession } from '../state/adminSession';
import { officeStatus } from '../state/office';
import { PinPad } from '../ui/PinPad';
import { OfficePayroll } from '../ui/PayrollAdmin';
import { clearOfficeLock } from './officeSession';
import type { AdminSession } from './api';

/** Fresh PIN confirmation expires after 10 minutes of being open on Pay & hours. */
export const PAY_HOURS_FRESH_PIN_MS = 10 * 60_000;

/**
 * Gabe & Renee only gate for Pay & hours (:
 * - Refuses non-admin coaches before any payroll data is requested.
 * - Requires a fresh PIN confirmation on entry (the existing Admin/Office session is never enough).
 */
export function PayHoursGate({ session, onBack }: { session: AdminSession; onBack?: () => void }) {
  const allowed = adminAllowed(signedInCoachKey(), officeStatus.value?.adminPeople);
  const [confirmedAt, setConfirmedAt] = useState<number | null>(null);
  const [expiredNote, setExpiredNote] = useState<string | null>(null);

  useEffect(() => {
    if (confirmedAt == null) return;
    const remaining = confirmedAt + PAY_HOURS_FRESH_PIN_MS - Date.now();
    if (remaining <= 0) {
      setConfirmedAt(null);
      setExpiredNote('Pay & hours locked after 10 minutes. Enter your PIN again to continue.');
      return;
    }
    const timer = window.setTimeout(() => {
      setConfirmedAt(null);
      setExpiredNote('Pay & hours locked after 10 minutes. Enter your PIN again to continue.');
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [confirmedAt]);

  if (!allowed) {
    return (
      <section class="mima-admin-panel mima-admin-pay-gate" aria-label="Pay & hours access restricted">
        <h2>Pay &amp; hours</h2>
        <p role="status">Pay &amp; hours is limited to Gabe and Renee.</p>
        {onBack && (
          <button type="button" class="mima-admin-home-back" onClick={onBack}>
            <span aria-hidden="true">‹</span> Admin home
          </button>
        )}
      </section>
    );
  }

  if (confirmedAt != null) {
    return (
      <div class="mima-admin-pay-unlocked" data-testid="pay-hours-unlocked">
        <div class="mima-admin-pay-bar">
          <p class="mima-admin-pay-note">PIN confirmed for Pay &amp; hours (Gabe &amp; Renee only).</p>
          <button
            type="button"
            class="mima-admin-home-back"
            onClick={() => {
              setConfirmedAt(null);
              setExpiredNote(null);
            }}
          >
            Lock Pay &amp; hours
          </button>
        </div>
        <OfficePayroll />
      </div>
    );
  }

  return (
    <section class="mima-admin-office-unlock mima-admin-pay-gate" aria-label="Confirm PIN for Pay & hours">
      <h2>Pay &amp; hours</h2>
      {expiredNote && <p class="mima-admin-office-locked" role="alert">{expiredNote}</p>}
      <p>Gabe and Renee only. Enter your personal PIN again to view staff hours, corrections and hourly rates.</p>
      <PinPad
        alpha
        title="Confirm your PIN for Pay & hours"
        maxLength={8}
        onSubmit={async (pin) => {
          try {
            const fresh = await api.auth(pin, 'admin', { personal: session.personalToken ?? null });
            if (fresh.role !== 'admin') return { ok: false, message: 'Pay & hours is limited to Gabe and Renee.' };
            officeAdminSession.value = fresh;
            clearOfficeLock();
            setExpiredNote(null);
            setConfirmedAt(Date.now());
            return { ok: true };
          } catch (e) {
            if (e instanceof NetworkError) return { ok: false, message: 'No wifi: unlocking Pay & hours needs the internet.' };
            if (e instanceof ApiError && e.status === 429) return { ok: false, message: lockoutMessage(e) };
            if (e instanceof ApiError && (e.code === 'admin_limited' || e.code === 'must_change')) return { ok: false, message: e.message };
            return { ok: false, message: "That PIN isn't right." };
          }
        }}
      />
    </section>
  );
}
