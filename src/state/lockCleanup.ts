// Gemini review of v1.14.44 (1.1): what a lock or "Sign out this device" clears besides the iPad session.
// - Coach Mode (no "Back to Student view" toast), the coach PIN session, the coach's personal session (on phones too: a
//   sign-out means the next person may not be that coach) and the Office session.
// - Office / Admin data held in memory (names, phone numbers, memberships, walk-ins, PIN status, lost items, suggestions).
// Renee's own marks (officeMarks) are kept: they are her notes on this iPad, not a session.
import { officeAdminSession } from './adminSession';
import { reviewerSession } from './review';
import { clearCoachModeQuietly } from './rosterMode';
import { onLock } from './store';
import { officeData, officeGuardians } from './office';
import { membershipsData } from './memberships';
import { walkInsData } from './walkIns';
import { adminPinsData } from './adminPins';
import { lostItems } from './lostFound';
import { suggestionsData } from './suggest';
import { officeLockedNote } from '../admin/officeSession';
import { clockAskPerson, clockNotice, clockNoticeOwner } from './clockNotice';
import { resetActionItems } from './actionItems';
import { adminHubOpen } from './adminHub';

export function clearSessionsOnLock(): void {
  clearCoachModeQuietly();
  officeAdminSession.value = null;
  reviewerSession.value = null;
  officeData.value = null;
  officeGuardians.value = {};
  membershipsData.value = null;
  walkInsData.value = null;
  adminPinsData.value = null;
  lostItems.value = null;
  suggestionsData.value = null;
  officeLockedNote.value = null;
  // v1.14.68 (Gemini LIVE review HIGH-1 + LOW): a lock forgets clock proofs, the Action Items / Admin Inbox list and the Admin sheet
  clockNoticeOwner.value = null;
  clockAskPerson.value = null;
  clockNotice.value = null;
  resetActionItems();
  adminHubOpen.value = false;
}

let installed: (() => void) | null = null;
/** Registers the cleanup with lock(). Safe to call more than once. */
export function installLockCleanup(): void {
  if (!installed) installed = onLock(() => clearSessionsOnLock());
}
installLockCleanup();
