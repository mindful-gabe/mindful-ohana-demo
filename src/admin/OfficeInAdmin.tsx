// v1.14.36 (Gabe 22 Nov 2:23 PM approved, item 8; flag MIMA_ADMIN_OFFICE): the in-app Office (PINs, coach PINs, messages setup, pay &
// hours, upcoming attendance and Renee's Office tabs) inside Admin, so settings live in one place. Admin's header keeps
// "Back to Attendance". Office needs an Admin session: Gabe or Renee unlock it here once with their own PIN (or the Admin PIN);
// the server refuses everyone else (item 9). The session is kept apart from the one Admin runs on (src/state/adminSession.ts).
import { useEffect } from 'preact/hooks';
import { api, ApiError, NetworkError } from '../api';
import { lockoutMessage } from '../api/lockout';
import { adminToken, officeAdminSession } from '../state/adminSession';
import { officeLeave, startOfficeInAdmin } from '../state/office';
import { OfficePanel } from '../ui/Office';
import { PinPad } from '../ui/PinPad';
import { useOfficeFromSession } from './officeAutoUnlock';
import { clearOfficeLock, useOfficeSession } from './officeSession';
import type { AdminSession } from './api';

// v1.14.38 renewal / 10-minute lock now lives in ./officeSession.ts (shared with Do today, Gemini review of v1.14.44, 1.2).

export function OfficeInAdmin({ session, onLeave }: { session: AdminSession; onLeave?: () => void }) {
  const { warn, lockedNote } = useOfficeSession();
  // v1.14.38 (review): an Office action that goes to the roster (a class card) leaves Admin, back to Attendance
  useEffect(() => {
    officeLeave.value = onLeave ?? null;
    return () => {
      officeLeave.value = null;
    };
  }, [onLeave]);
  // v1.14.43 (CALAHR 23 Nov C): Gabe or Renee already signed in with their own PIN: open Office with that session (the server
  // checks it is them), no second PIN. After Office locks itself for no use, the PIN pad comes back.
  const auto = useOfficeFromSession(session.personalToken, { skip: !!lockedNote, onUnlocked: startOfficeInAdmin });
  if (!adminToken() && auto === 'trying') {
    return (
      <section class="mima-admin-office-unlock" aria-label="Opening Admin settings">
        <p role="status" class="pin-status"><span class="pin-spinner" aria-hidden="true" /> Opening Admin settings…</p>
      </section>
    );
  }
  if (adminToken()) {
    return (
      <>
        {warn && <div class="mima-admin-office-warn" role="status">Admin settings lock in under a minute unless you keep using them.</div>}
        <OfficePanel embedded />
      </>
    );
  }
  return (
    <section class="mima-admin-office-unlock" aria-label="Unlock Admin settings">
      <h2>Admin settings</h2>
      {lockedNote && <p class="mima-admin-office-locked" role="alert">{lockedNote}</p>}
      <p>PINs, coach PINs, messages setup, pay &amp; hours and the daily Admin lists. Gabe or Renee: your own PIN (or the Admin PIN).</p>
      <PinPad
        alpha
        title="Your PIN for Admin"
        maxLength={8}
        onSubmit={async (pin) => {
          try {
            const s = await api.auth(pin, 'admin', { personal: session.personalToken ?? null });
            if (s.role !== 'admin') return { ok: false, message: 'Admin is limited to Gabe and Renee.' };
            officeAdminSession.value = s;
            clearOfficeLock();
            await startOfficeInAdmin();
            return { ok: true };
          } catch (e) {
            if (e instanceof NetworkError) return { ok: false, message: 'No wifi: unlocking Admin settings needs the internet.' };
            if (e instanceof ApiError && e.status === 429) return { ok: false, message: lockoutMessage(e) };
            if (e instanceof ApiError && (e.code === 'admin_limited' || e.code === 'must_change')) return { ok: false, message: e.message };
            return { ok: false, message: "That PIN isn't right." };
          }
        }}
      />
    </section>
  );
}
