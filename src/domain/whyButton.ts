// v1.7.4 (Gabe, 16 Nov 2026): the status-dependent Coach view button. Exactly one shows at a time and
// it follows the row's mark (the same store signal the roster card uses), including a tap made in the
// Coach view and a queued offline tap. Not yet marked: neither shows; the space is kept so nothing jumps.
// Both are greyed and disabled in v1.7.4 (no backend yet).
import type { AttendanceMark } from './attendanceMark';

export const WHY_ABSENT_BUTTON = 'Check in on Student (why absent?)';
export const WHY_PRESENT_BUTTON = 'Check bookings (why present?)';

export type WhyButton = 'why-absent' | 'why-present' | null;

export function whyButtonFor(mark: AttendanceMark): WhyButton {
  if (mark === 'absent') return 'why-absent';
  if (mark === 'present') return 'why-present';
  return null;
}

export function whyButtonLabel(b: WhyButton): string | null {
  return b === 'why-absent' ? WHY_ABSENT_BUTTON : b === 'why-present' ? WHY_PRESENT_BUTTON : null;
}
