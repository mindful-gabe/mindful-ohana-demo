// v1.14.35 (Gabe 22 Nov 3:10 PM, item 9): Admin and Office are for Gabe and Renee only. The SERVER enforces it (server/adminAccess.mjs:
// no Admin session, no Admin data for anyone else); this only lets the app say so at once when another coach taps Admin or Office.
import { officeStatus } from './office';
import { activeReviewer } from './review';
import { elevation, showToast } from './store';

export const ADMIN_LIMITED_TEXT = 'Admin is limited to Gabe and Renee.';

/** May this coach key open Admin / Office? The site's list (MIMA_ADMIN_PEOPLE) if it names one, else Gabe and Renee. */
export function adminAllowed(key: string | null | undefined, list: string[] | null | undefined = officeStatus.value?.adminPeople): boolean {
  if (!key) return false;
  if (list && list.length) return list.includes(key);
  return key === 'gabe' || /^ren/.test(key);
}

/** The coach the app knows is signed in (personal session, or their own PIN in the Coach dialog), or null when it doesn't know. */
export function signedInCoachKey(): string | null {
  const r = activeReviewer.value?.key;
  if (r) return r;
  const e = elevation.value;
  return e && e.expiresAt > Date.now() && e.who?.key ? e.who.key : null;
}

/** v1.14.38 (review R9): a coach the app knows is signed in, who is not Gabe or Renee (their tiles are hidden). */
export function knownNonAdmin(): boolean {
  const key = signedInCoachKey();
  return !!key && !adminAllowed(key);
}

/** true (and the message shown) when a known, non-admin coach taps Admin or Office. Unknown = the server decides. */
export function adminLimitedNow(): boolean {
  const key = signedInCoachKey();
  if (!key || adminAllowed(key)) return false;
  showToast(ADMIN_LIMITED_TEXT, 'warn');
  return true;
}
