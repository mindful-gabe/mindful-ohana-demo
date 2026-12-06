import type { StudentProfileSummaryData } from './studentProfileSummaryTypes';
import type { AdminStudentHistory } from './studentHistoryTypes';

export interface AdminStudentName {
  id: string;
  name: string;
}

export interface AdminEnrollment {
  id: string;
  studentId: string;
  classId: string | null;
  className: string;
  status: string;
  firstDay: string | null;
  lastDay: string | null;
}

export interface ClassEnrollment extends AdminEnrollment {
  studentName: string;
  rate: { percent: number; attended: number; possible: number } | null;
}

export interface AdminClass {
  id: string;
  name: string;
  code: string | null;
  status: string;
  capacity: number | null;
  filled: number | null;
  dayOfWeek?: string;
  ageGroup?: string;
  location?: string;
  availabilityLabel?: string;
  heldNotCounted?: number;
  overbooked?: boolean;
  square?: SquareCheck | null;
  available: number | null;
  enrollments: ClassEnrollment[];
}

export type AdminDayRoster = Pick<AdminClass, 'id' | 'name' | 'status' | 'code' | 'dayOfWeek'> & {
  enrollments: (Pick<ClassEnrollment, 'id' | 'studentId' | 'studentName' | 'status'> & { rank: string | null; photo: string | null })[];
};

export type SquareCheck =
  | { status: 'checked'; available: number }
  | { status: 'unconfigured' | 'untracked' | 'unavailable' };

export interface AdminMembership {
  id: string;
  name: string;
  status: string | null;
  monthlyRate: number | null;
  billingSystem: string | null;
  enrollments: AdminEnrollment[];
}

export interface AdminBilling {
  /** enrolled: Students."enrolled?" is "yes" (an active student; the Students list's default). Missing on older servers. */
  students: (AdminStudentName & { memberships: AdminMembership[] | null; enrolled?: boolean })[];
}

export interface AdminSessionDate {
  date: string;
  classId: string | null;
  className: string;
  enrollmentIds: string[];
}

export interface AdminStudent extends AdminStudentName, Partial<AdminStudentHistory> {
  first: string;
  last: string;
  age: number | null;
  rank: string;
  status: string;
  enrollments: AdminEnrollment[];
  memberships: AdminMembership[] | null;
  sessions: AdminSessionDate[];
  summary?: StudentProfileSummaryData;
  credits?: { date: string; credits: number }[];
}

export interface AdminAccess {
  authorized: boolean;
  coaches: { key: string; first: string }[];
}
