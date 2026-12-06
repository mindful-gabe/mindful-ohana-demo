// Nov 28, 2026: Date-picker past class-day indicators behind MIMA_PAST_EDIT_SESSION.
// Flag OFF = returns exact existing classes, aria-label suffix, no dot, and original helper text.
import '../styles/past-edit.css';
import type { DateMode } from '../domain/dates';
import { pastDayClassMarker } from '../domain/pastEdit';
import { classDayCounts, classDayOpts } from '../state/classDays';
import { pastEditSessionOn } from '../state/pastEdit';
import { today } from '../state/store';

export interface PastDatePickerDayMeta {
  extraClass: string;
  ariaSuffix: string;
  showClassDot: boolean;
}

const DEFAULT_PAST_NOTE = 'Attendance is locked. A coach can unlock one class for 5 minutes.';
const SESSION_PAST_NOTE = 'Attendance is locked. Dots mark class days. A coach can edit a class, then lock it when done.';

/** Per-day class, aria-label suffix, and dot indicator for DatePicker (null when flag is off). */
export function pastDatePickerDay(date: string, mode: DateMode): PastDatePickerDayMeta | null {
  if (!pastEditSessionOn.value) return null;
  if (mode !== 'past') {
    return {
      extraClass: '',
      ariaSuffix: mode === 'future' ? ', planned' : ', today',
      showClassDot: false,
    };
  }
  const info = pastDayClassMarker(date, today.value, classDayCounts.value, classDayOpts(today.value));
  if (info.hasClasses) {
    return {
      extraClass: 'day--has-classes',
      ariaSuffix: ', past, coach PIN to edit, classes held',
      showClassDot: true,
    };
  }
  return {
    extraClass: 'day--no-classes',
    ariaSuffix: info.isClosed ? ', past, studio closed' : ', past, no classes',
    showClassDot: false,
  };
}

/** Helper note text for the "Past dates" bullet in DatePicker. */
export function pastDatePickerNote(): string {
  return pastEditSessionOn.value ? SESSION_PAST_NOTE : DEFAULT_PAST_NOTE;
}
