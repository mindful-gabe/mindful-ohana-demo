import type { BirthdaysReport } from '../src/admin/birthdaysTypes';
// Made-up, browser-safe report. No server configuration, DOB or birth years.
export function birthdayReport(): BirthdaysReport {
  const monday = { id: 'fixture-monday', name: 'Monday 4 PM Sample class', day: 'Monday', time: '4:00 PM',
    dayOfWeek: 'Monday', code: 'ID_01', status: 'Active: Current' };
  const tuesday = { id: 'fixture-tuesday', name: 'Tuesday 3:10 PM Sample class', day: 'Tuesday', time: '3:10 PM',
    dayOfWeek: 'Tuesday', code: 'ID_04', status: 'Active: Current' };
  return {
    asOf: '2026-11-18', window: { from: '2026-11-18', to: '2026-12-18' }, week: { from: '2026-11-16', to: '2026-11-22' },
    totals: { today: 1, thisWeek: 2, upcoming: 3, noBirthdayOnFile: 2 }, classes: [monday, tuesday],
    dates: [
      { date: '2026-11-18', today: true, thisWeek: true, students: [
        { studentId: 'fixture-alpha', studentName: 'Sample Alpha', birthdayMonthDay: '11-18', turningAge: 8, daysUntil: 0, classes: [monday, tuesday] },
      ] },
      { date: '2026-11-22', today: false, thisWeek: true, students: [
        { studentId: 'fixture-bravo', studentName: 'Sample Bravo', birthdayMonthDay: '11-22', turningAge: 10, daysUntil: 4, classes: [tuesday] },
      ] },
      { date: '2026-12-18', today: false, thisWeek: false, students: [
        { studentId: 'fixture-charlie', studentName: 'Sample Charlie', birthdayMonthDay: '12-18', turningAge: 9, daysUntil: 30, classes: [] },
      ] },
    ],
  };
}
