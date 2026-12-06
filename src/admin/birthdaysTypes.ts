export interface BirthdayClass {
  id: string;
  name: string;
  day: string;
  time: string;
  code: string | null;
  status: string;
  dayOfWeek: string;
}
export interface BirthdayStudent {
  studentId: string;
  studentName: string;
  /** Observed birthday MM-DD; Feb 29 is observed on Feb 28 in a non-leap year. */
  birthdayMonthDay: string;
  turningAge: number;
  daysUntil: number;
  classes: BirthdayClass[];
}
export interface BirthdayDate {
  /** Upcoming celebration date, never the student's date of birth. */
  date: string;
  today: boolean;
  thisWeek: boolean;
  students: BirthdayStudent[];
}
export interface BirthdaysReport {
  asOf: string;
  window: { from: string; to: string };
  week: { from: string; to: string };
  totals: { upcoming: number; today: number; thisWeek: number; noBirthdayOnFile: number };
  classes: BirthdayClass[];
  dates: BirthdayDate[];
}
export interface BirthdaysFilters { day: string; classId: string }
/** Both filters must match the same current class. Preserve all of a selected student's classes. */
export function filterBirthdays(dates: BirthdayDate[], filters: BirthdaysFilters): BirthdayDate[] {
  return dates.map((group) => ({ ...group, students: group.students.filter((row) =>
    (!filters.day && !filters.classId) || row.classes.some((cls) =>
      (!filters.day || cls.day === filters.day) && (!filters.classId || cls.id === filters.classId))) }))
    .filter((group) => group.students.length > 0);
}
export function birthdayLabel(monthDay: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(`2000-${monthDay}T12:00:00Z`));
}
