// v1.14.44 (CALAHR 23 Nov C, Gabe: one sign-in): Gabe or Renee, already signed in on this device with their own PIN, open Office
// (Office & settings, Prospects / Members do today) with that sign-in instead of typing the PIN again. The server checks the
// personal session is one of MIMA_ADMIN_PEOPLE; anyone else just gets the PIN pad, as before.
// Gemini review of v1.14.44 (1.2): the answer is ignored if the screen closed, the device locked / signed out, or the
// personal session changed while it was on its way (no Office session "coming back" after Admin closed); while Office is
// locked for no use (officeSession.ts) it does not auto-unlock; and it starts as 'trying' so the PIN pad never flashes.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api';
import { adminToken, officeAdminSession } from '../state/adminSession';
import { reviewerSession } from '../state/review';
import { deviceSession } from '../state/store';
import { officeLockedNote } from './officeSession';

export type AutoUnlock = 'idle' | 'trying' | 'done';

function canTry(personal: string | null | undefined, skip: boolean | undefined): boolean {
  return !skip && !officeLockedNote.peek() && !adminToken() && !!personal && !!api.officeFromSession;
}

export function useOfficeFromSession(personal: string | null | undefined, opts: { skip?: boolean; onUnlocked?: () => Promise<void> | void } = {}): AutoUnlock {
  const locked = officeLockedNote.value; // re-render when Office locks / unlocks
  const [state, setState] = useState<AutoUnlock>(() => (canTry(personal, opts.skip) ? 'trying' : 'idle'));
  const started = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => {
    alive.current = false;
  }, []);
  useEffect(() => {
    if (started.current || !canTry(personal, opts.skip)) {
      if (!started.current && state === 'trying') setState('idle');
      return;
    }
    started.current = true;
    setState('trying');
    const device = deviceSession.peek()?.token ?? null;
    void api.officeFromSession!(personal!)
      .then(async (s) => {
        const stillHere =
          alive.current &&
          (deviceSession.peek()?.token ?? null) === device &&
          (reviewerSession.peek()?.token ?? personal) === personal &&
          !officeLockedNote.peek();
        if (stillHere && s.role === 'admin' && !adminToken()) {
          officeAdminSession.value = s;
          await opts.onUnlocked?.();
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive.current) setState('done');
      });
  }, [personal, opts.skip, locked]);
  return state;
}
