// v1.14.36 (Gabe item 8): the Admin session that Office needs. Either the iPad's Admin elevation (the old Office sheet, opened with
// the Admin PIN) or, inside Admin, an Office session that Gabe or Renee unlocked with their own PIN there. It is kept apart from
// the Coach-mode elevation so opening Office inside Admin never swaps the session the Admin app itself runs on.
import { signal } from '@preact/signals';
import type { AuthSession } from '../api';
import { elevation } from './store';

export const officeAdminSession = signal<AuthSession | null>(null);

/** The Admin token for Office calls, or null when there is none (or it has run out). */
export function adminToken(): string | null {
  const e = elevation.value;
  if (e && e.role === 'admin' && e.expiresAt > Date.now()) return e.token;
  const o = officeAdminSession.value;
  return o && o.role === 'admin' && o.expiresAt > Date.now() ? o.token : null;
}
