import type { Attachment } from '../api';
import { compareClassScheduleOrder } from './classScheduleOrder';

export type TrialWaitlistStatus = 'Trial' | 'Waitlisted';
export interface TrialWaitlistEnrollment {
  enrollmentId: string;
  studentId: string;
  studentName: string;
  photos?: Attachment[];
  rank?: string | null;
  startedOn?: string | null;
  status: TrialWaitlistStatus;
  enrollmentStatus: string;
  startDate: string | null;
  createdDate: string | null;
  waitingSince: string | null;
  daysWaiting: number | null;
  age: number | null;
  birthMonth: string | null;
}
export interface TrialWaitlistClass {
  id: string;
  name: string;
  code: string | null;
  status: string;
  dayOfWeek: string;
  day: string;
  time: string;
  capacity: number | null;
  filled: number | null;
  available: number | null;
  readyToOffer: boolean;
  enrollments: TrialWaitlistEnrollment[];
}
export interface TrialsWaitlistReport {
  asOf: string;
  week: { from: string; to: string };
  totals: { trialsThisWeek: number; waitlisted: number; classesWithOpenSpots: number };
  classes: TrialWaitlistClass[];
}
export interface TrialsWaitlistFilters {
  classId: string;
  day: string;
  status: '' | TrialWaitlistStatus;
  readyOnly: boolean;
}
export function compareWaiting(a: TrialWaitlistEnrollment, b: TrialWaitlistEnrollment): number {
  return (b.daysWaiting ?? -1) - (a.daysWaiting ?? -1) || a.studentName.localeCompare(b.studentName) ||
    a.enrollmentId.localeCompare(b.enrollmentId) || a.studentId.localeCompare(b.studentId);
}
/** Keep empty classes in the unfiltered board so open spots remain visible. */
export function filterTrialsWaitlist(classes: TrialWaitlistClass[], filters: TrialsWaitlistFilters): TrialWaitlistClass[] {
  return classes.filter((cls) => (!filters.classId || cls.id === filters.classId) &&
    (!filters.day || cls.day === filters.day) && (!filters.readyOnly || cls.readyToOffer))
    .map((cls) => ({ ...cls, enrollments: cls.enrollments.filter((row) => !filters.status || row.status === filters.status).sort(compareWaiting) }))
    .filter((cls) => !filters.status || cls.enrollments.length > 0)
    .sort((a, b) => (b.enrollments[0]?.daysWaiting ?? -1) - (a.enrollments[0]?.daysWaiting ?? -1) ||
      compareClassScheduleOrder(a, b));
}
