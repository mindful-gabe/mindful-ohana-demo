// v1.7.5 (Gabe, 16 Nov 2026): the Present / Absent / not-yet-marked photo looks the same in every view
// (roster card, Coach view, Students' View / Info): Present = the small green check in the top right
// corner (never a big check over the face), Absent = the small slate "Absent" pill and the muted photo,
// not marked = the softly dimmed photo. Every view puts photoMarkClass(mark) on the photo box and renders
// <PhotoMarks> inside it; the look lives in one place (src/styles/v175.css, .photo-mark rules).
import type { AttendanceMark } from '../domain/attendanceMark';
import { AbsentMark, PresentCheck } from './icons';

export const PHOTO_MARK_CLASS = 'photo-mark';

/** "photo-mark photo-mark--present" (or --absent / --blank) for the photo box. */
export function photoMarkClass(mark: AttendanceMark): string {
  return `${PHOTO_MARK_CLASS} ${PHOTO_MARK_CLASS}--${mark}`;
}

/**
 * The mark drawn over the photo: the small check (Present), a CENTRED "ABSENT" badge over the darkened photo (v1.14.63, Gabe
 * Nov 25-26; was a small corner pill), or nothing (unmarked = full grayscale, on every date incl. Planned days). The same in
 * every view: roster cards, Student details, Coach details, Coach view (src/styles/v11463.css).
 */
export function PhotoMarks({ mark }: { mark: AttendanceMark }) {
  if (mark === 'present') return <PresentCheck />;
  if (mark === 'absent') {
    return (
      <span class="photo-absent-badge" aria-hidden="true">
        ABSENT
      </span>
    );
  }
  return null;
}
/** v1.14.63: the old corner pill, kept for anything that still imports it. */
export { AbsentMark };
