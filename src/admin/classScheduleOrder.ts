import { compareScheduledClasses } from './adminClassSchedule';
import type { TrialWaitlistClass } from './trialsWaitlistTypes';

// The shared comparator reads AM/PM times from names. Normalize the report's
// separate time field so it also handles 24-hour times and ignores name/code order.
function scheduleTimeName(value: string): string {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(value.trim());
  if (!match) return '';
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  const period = match[3]?.toLowerCase();
  if (minute > 59 || (period ? hour < 1 || hour > 12 : hour > 23)) return '';
  const hour24 = period ? hour % 12 + (period === 'pm' ? 12 : 0) : hour;
  return `${hour24 % 12 || 12}:${String(minute).padStart(2, '0')} ${hour24 >= 12 ? 'PM' : 'AM'}`;
}

export function compareClassScheduleOrder(a: TrialWaitlistClass, b: TrialWaitlistClass): number {
  const scheduled = (entry: TrialWaitlistClass) => ({
    dayOfWeek: entry.dayOfWeek || entry.day,
    name: scheduleTimeName(entry.time),
    status: entry.status,
    code: null,
  });
  return compareScheduledClasses(scheduled(a), scheduled(b)) ||
    a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}
