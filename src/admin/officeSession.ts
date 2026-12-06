// Gemini review of v1.14.44 (1.2): one Office-session lifecycle shared by Office & settings and Prospects / Members do today.
// - Renews the 10-minute Office session while it is being used (taps / keys), warns in the last minute.
// - Left alone, it ends after 10 minutes and Office stays LOCKED (officeLockedNote, kept across tab switches and remounts)
//   until Gabe or Renee type their PIN again (or the device is locked / signed out and signed in again); the one-sign-in auto-unlock does not quietly reopen it.
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api';
import { officeAdminSession } from '../state/adminSession';

/** v1.14.38: renew the Office session while it is in use when it has less than this left (the server allows 10 minutes). */
export const RENEW_UNDER_MS = 5 * 60_000;
export const WARN_UNDER_MS = 60_000;
export const OFFICE_LOCKED_TEXT = 'Admin settings locked after 10 minutes without use. Enter your PIN to open them again.';

/** Set when the Office session ran out without use; cleared by a PIN unlock or a device lock / sign-out. */
export const officeLockedNote = signal<string | null>(null);

/** Ends an expired Office session and locks Office. Returns true when it locked. */
export function lockOfficeIfExpired(now = Date.now()): boolean {
  const o = officeAdminSession.peek();
  if (!o || o.expiresAt > now) return false;
  officeAdminSession.value = null;
  officeLockedNote.value = OFFICE_LOCKED_TEXT;
  return true;
}

/** A PIN unlock clears the lock. */
export function clearOfficeLock(): void {
  officeLockedNote.value = null;
}

export function useOfficeSession(): { live: boolean; warn: boolean; lockedNote: string | null } {
  const [tick, setTick] = useState(0);
  const o = officeAdminSession.value;
  const lockedNote = officeLockedNote.value;
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 5_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    let busy = false;
    const onUse = () => {
      const cur = officeAdminSession.value;
      if (!cur || busy || cur.expiresAt - Date.now() > RENEW_UNDER_MS || cur.expiresAt <= Date.now()) return;
      busy = true;
      void api.refreshCoachSession(cur.token)
        .then((n) => {
          if (officeAdminSession.value?.token === cur.token && n.role === 'admin') officeAdminSession.value = { ...cur, ...n };
        })
        .catch(() => undefined)
        .finally(() => (busy = false));
    };
    window.addEventListener('pointerdown', onUse, true);
    window.addEventListener('keydown', onUse, true);
    return () => {
      window.removeEventListener('pointerdown', onUse, true);
      window.removeEventListener('keydown', onUse, true);
    };
  }, []);
  const left = o ? o.expiresAt - Date.now() : 0;
  useEffect(() => {
    lockOfficeIfExpired();
  }, [tick, o, left]);
  return { live: !!o && left > 0, warn: !!o && left > 0 && left <= WARN_UNDER_MS, lockedNote: o && left > 0 ? null : lockedNote };
}
