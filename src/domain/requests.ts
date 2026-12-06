import { studio, teamSignOff, thanksLower, voice } from '../config/studio';
// v1.9.0: member requests Renee handles (pause, class switch, make-up, cancel, card update, gi, schedule).
// Each has a checklist that follows the studio SOPs and a warm reply draft. Replies only go to the coach review queue.
export type RequestType = 'pause' | 'class-switch' | 'make-up' | 'cancel' | 'card-update' | 'gi' | 'schedule' | 'other';
export type RequestStatus = 'new' | 'in-progress' | 'waiting-family' | 'done';

export const REQUEST_TYPES: RequestType[] = ['pause', 'class-switch', 'make-up', 'cancel', 'card-update', 'gi', 'schedule', 'other'];
export const REQUEST_LABEL: Record<RequestType, string> = {
  pause: 'Pause',
  'class-switch': 'Class switch',
  'make-up': 'Make-up',
  cancel: 'Cancel',
  'card-update': 'Card update',
  gi: 'Gi / size',
  schedule: 'Schedule question',
  other: 'Other',
};
export const STATUS_LABEL: Record<RequestStatus, string> = { new: 'New', 'in-progress': 'In progress', 'waiting-family': 'Waiting on family', done: 'Done' };

export interface Step {
  id: string;
  text: string;
  /** Where it is done (shown as a small tag). */
  where?: 'Airtable' | 'Spark' | 'Square' | 'Quo' | 'Studio';
}

/** First step on every request (Gabe's rule): the FULL combined last name. */
const NAME_STEP: Step = { id: 'name', text: 'Find the student by their FULL combined last name (e.g. "Kano Piper", "Ortiz-Kahananui"). Some records have double spaces or a (B2S) tag, so search by last name.', where: 'Airtable' };

export const CHECKLIST: Record<RequestType, Step[]> = {
  pause: [
    NAME_STEP,
    { id: 'dates', text: 'Confirm the last class before the pause and the first class back (both on the class weekday).' },
    { id: 'status', text: 'Enrollments: status "Enrolled! - Paused" (spot held) or "Paused - Spot Not Held" (spot released).', where: 'Airtable' },
    { id: 'pausedates', text: 'Fill pause_starts_after and pause_ends, plus a short note in notes_about_enrollment.', where: 'Airtable' },
    { id: 'billing', text: 'Pause the membership billing for the same dates.', where: 'Spark' },
    { id: 'reply', text: 'Reply to the family with the dates (draft below goes to coach review).', where: 'Quo' },
  ],
  'class-switch': [
    NAME_STEP,
    { id: 'spot', text: 'Check the new class has a spot (Classes spots / waitlist).', where: 'Airtable' },
    { id: 'old', text: 'OLD enrollment: status "Enrolled! - Switching Soon" + last_day_of_class (class weekday). Note: "Switching to <new class> starting <date>".', where: 'Airtable' },
    { id: 'new', text: 'NEW enrollment for the new class (first_day_of_class on its weekday). Note: "Switched from <old class>".', where: 'Airtable' },
    { id: 'both', text: 'Make sure the switch note is on BOTH Enrollments records.', where: 'Airtable' },
    { id: 'remove', text: 'On/after the last day, run "Remove from Class" on the old enrollment (Sunday prep).', where: 'Airtable' },
    { id: 'billing', text: 'If times per week changed, update the membership price.', where: 'Spark' },
    { id: 'stock', text: 'A spot opened in the old class: update class stock, and check its waitlist.', where: 'Square' },
    { id: 'reply', text: 'Reply to the family (draft below).', where: 'Quo' },
  ],
  'make-up': [
    NAME_STEP,
    { id: 'room', text: 'Check the make-up class has room that day and fits their age group.' },
    { id: 'book', text: 'Point them to the make-up booking page (code MAKE-UP) or book it for them.', where: 'Studio' },
    { id: 'reply', text: 'Reply to the family (draft below).', where: 'Quo' },
  ],
  cancel: [
    NAME_STEP,
    { id: 'why', text: 'Ask (kindly) why, and offer a pause or a different class time first.' },
    { id: 'last', text: 'Enrollments: status "Enrolled! - Cancelling Soon" + last_day_of_class (class weekday).', where: 'Airtable' },
    { id: 'remove', text: 'On/after the last day, run "Remove from Class" (never delete the record).', where: 'Airtable' },
    { id: 'billing', text: 'End the membership after the final billing period.', where: 'Spark' },
    { id: 'stock', text: 'A spot opened: update class stock and check the waitlist.', where: 'Square' },
    { id: 'reply', text: 'Reply to the family (draft below).', where: 'Quo' },
  ],
  'card-update': [
    NAME_STEP,
    { id: 'invoice', text: 'Declined card: open the membership and note the amount due and the invoice.', where: 'Spark' },
    { id: 'link', text: 'Actions > "Email Card Update Link" (leave "Update payment method to autocharge?" and "Accept Credit Card?" checked).', where: 'Spark' },
    { id: 'text', text: 'Text the family a friendly heads-up that the link is in their email (draft below).', where: 'Quo' },
    { id: 'verify', text: 'After they update: membership is on autoCharge with the new card, and overdue is $0 (or the late fee is settled).', where: 'Spark' },
    { id: 'note', text: 'Note it in the billing notes.', where: 'Airtable' },
  ],
  gi: [
    NAME_STEP,
    { id: 'size', text: 'Confirm the size (check belt_size_needed / ask height and weight).', where: 'Airtable' },
    { id: 'stock', text: 'Check stock; order or invoice it.', where: 'Square' },
    { id: 'handoff', text: 'Hand it to the coach for the next class.', where: 'Studio' },
    { id: 'reply', text: 'Reply to the family (draft below).', where: 'Quo' },
  ],
  schedule: [
    NAME_STEP,
    { id: 'answer', text: 'Check the class times / spots for their age group.', where: 'Airtable' },
    { id: 'reply', text: 'Reply to the family (draft below).', where: 'Quo' },
  ],
  other: [NAME_STEP, { id: 'reply', text: 'Reply to the family (draft below).', where: 'Quo' }],
};

export interface ReplyVars {
  guardian: string | null;
  student: string;
  details?: string;
  giLink?: string;
}
/** Platform phase 3: the studio's team sign-off (config). */
const SIGN = teamSignOff();
const first = (s: string | null | undefined) => (s ?? '').trim().split(/\s+/)[0] || '';

export function replyDraft(type: RequestType, v: ReplyVars): string {
  const g = first(v.guardian) || 'there';
  const s = first(v.student) || 'your child';
  switch (type) {
    case 'pause':
      return `${voice().greeting} ${g}! We've got ${s}'s pause noted. [Last class: DATE, back on: DATE.] ${voice().thanks} for letting us know, and we'll see ${s} when you're back! ${SIGN}`;
    case 'class-switch':
      return `${voice().greeting} ${g}! We can switch ${s} to [NEW CLASS] starting [DATE]. ${s}'s last [OLD CLASS] will be [DATE]. ${voice().thanks}! ${SIGN}`;
    case 'make-up':
      return `${voice().greeting} ${g}! ${s} is welcome to make up a class. You can book it at ${studio.operations.makeupBookingUrl} (code ${studio.operations.makeupCode}) so we can plan for ${s}. ${voice().thanks}! ${SIGN}`;
    case 'cancel':
      return `${voice().greeting} ${g}, ${thanksLower()} for letting us know. We've noted ${s}'s last class as [DATE]. If a pause or a different class time would help instead, we're happy to set that up. It's been a joy having ${s} on the mat! ${SIGN}`;
    case 'card-update':
      return `${voice().greeting} ${g}! Just a heads-up that the card on file for ${s}'s membership didn't go through this month. We emailed you a secure link to update it. ${voice().thanks}, and let us know if you have any questions! ${SIGN}`;
    case 'gi':
      return `${voice().greeting} ${g}! We can get ${s} a gi in size [SIZE].${v.giLink ? ` You can order it here: ${v.giLink}.` : ''} We'll have it ready at class. ${voice().thanks}! ${SIGN}`;
    case 'schedule':
      return `${voice().greeting} ${g}! [ANSWER]. ${voice().thanks} for asking! ${SIGN}`;
    default:
      return `${voice().greeting} ${g}! ${SIGN}`;
  }
}

/** True while the reply still has a [PLACEHOLDER] for Renee to fill in (Approve stays off). */
export function hasPlaceholder(text: string): boolean {
  return /\[[^\]\n]{2,80}\]/.test(text);
}
