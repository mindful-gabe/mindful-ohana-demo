import type { Attachment } from '../api';

export interface StudentDirectoryRow {
  id: string;
  name: string;
  lastName: string;
  age: number | null;
  birthMonth: string | null;
  dobMissing: boolean;
  enrolled: boolean;
  types: string[];
  rank: string;
  photos?: Attachment[];
  startedOn?: string | null;
  enrollmentCount: number;
  guardians: string[];
  enrollments: { id: string; classId: string | null; className: string; firstDay?: string | null; lastDay?: string | null }[];
}
