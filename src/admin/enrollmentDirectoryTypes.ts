import type { Attachment } from '../api';
import type { StatusGroup } from './enrollmentStatus';
import type { AdminEnrollment } from './types';

export interface EnrollmentDirectoryRow extends AdminEnrollment {
  studentName: string;
  photos?: Attachment[];
  rank?: string | null;
  startedOn?: string | null;
  classCode: string | null;
  dayOfWeek: string;
  statusGroup: StatusGroup;
  pauseStart: string | null;
  pauseEnd: string | null;
  countsTowardSpots: boolean;
  membershipLinked: boolean;
  switchedFrom: string[];
  switchedTo: string[];
  rate: { present: number; possible: number };
}
