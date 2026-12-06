export const dataHealthIssues = ['enrollment-class', 'student-dob', 'negative-spots', 'attendance-link', 'square-mismatch'] as const;
export type DataHealthIssue = typeof dataHealthIssues[number];

export interface DataHealthItem {
  id: string;
  title: string;
  detail: string;
  date?: string;
  student?: { id: string; name: string };
  classId?: string;
}

export interface DataHealthPage {
  items: DataHealthItem[];
  total: number;
  pageSize: number;
  unchecked?: number;
  period?: { from: string; to: string };
}
