import type { ReportMark } from './reportTypes';
import type { AdminSessionDate } from './types';

export interface HistorySession {
  date: string;
  mark: ReportMark;
  kind: 'regular' | 'makeup' | 'trial';
  source: 'current' | 'historical' | 'both';
  inferred?: boolean;
}

interface HistoryClass {
  classId: string | null;
  className: string;
}

interface MarkCounts {
  attended: number;
  absent: number;
  unmarked: number;
}

export interface AdminStudentHistory {
  totals: MarkCounts & {
    makeups: number;
    trials: number;
    firstAttended: string | null;
    lastAttended: string | null;
    classesEver: number;
  };
  byClass: (HistoryClass & { attended: number; first: string | null; last: string | null })[];
  byEnrollment: (MarkCounts & {
    enrollmentId: string;
    className: string;
    status: string;
    firstDay: string | null;
    lastDay: string | null;
    first: string | null;
    last: string | null;
    sessions: HistorySession[];
  })[];
  unassigned: (HistoryClass & { sessions: HistorySession[] })[];
  credits: { date: string; credits: number }[];
  sessions: AdminSessionDate[];
}
