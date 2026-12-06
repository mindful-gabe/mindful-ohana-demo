import type { AdminClass } from './types';

type ScheduledClass = Pick<AdminClass, 'name' | 'status' | 'code' | 'dayOfWeek'>;

export const classWeekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export function classWeekday(entry: ScheduledClass) {
  for (const value of [entry.dayOfWeek, entry.name]) {
    const prefix = value?.trim().slice(0, 3).toLowerCase();
    const day = classWeekdays.find((candidate) => candidate.slice(0, 3).toLowerCase() === prefix);
    if (day) return day;
  }
  return undefined;
}

export function classTimeOfDay(entry: ScheduledClass) {
  const time = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(entry.name);
  if (!time) return 24 * 60;
  return (Number(time[1]) % 12 + (time[3].toLowerCase() === 'pm' ? 12 : 0)) * 60 + Number(time[2] ?? 0);
}

export function isCurrentScheduledClass(entry: ScheduledClass) {
  return /^Active:/i.test(entry.status) && entry.code !== 'ID_99' && !/^#?14\s*[-–]\s*credit\b/i.test(entry.name);
}

export function compareScheduledClasses(a: ScheduledClass, b: ScheduledClass) {
  const weekdayIndex = (entry: ScheduledClass) => {
    const day = classWeekday(entry);
    return day ? classWeekdays.indexOf(day) : classWeekdays.length;
  };
  return weekdayIndex(a) - weekdayIndex(b) || classTimeOfDay(a) - classTimeOfDay(b) ||
    (a.code ?? '').localeCompare(b.code ?? '') || a.name.localeCompare(b.name);
}
