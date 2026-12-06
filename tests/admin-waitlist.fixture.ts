import type { TrialsWaitlistReport } from '../src/admin/trialsWaitlistTypes';
// Pure browser-safe fake report: never imports server configuration into a UI test entry.
export function waitlistReport(): TrialsWaitlistReport {
  const row = { enrollmentId: 'fixture-wait', studentId: 'fixture-alpha', studentName: 'Sample Alpha',
    status: 'Waitlisted' as const, enrollmentStatus: 'Waitlisted', startDate: null,
    createdDate: '2026-10-01', waitingSince: '2026-10-01', daysWaiting: 52, age: 8, birthMonth: '2018-02' };
  return { asOf: '2026-11-22', week: { from: '2026-11-16', to: '2026-11-22' },
    totals: { trialsThisWeek: 1, waitlisted: 2, classesWithOpenSpots: 2 }, classes: [
      { id: 'fixture-tuesday', name: 'Tuesday 3:10 PM Sample class', code: 'ID_04', status: 'Active: Current', dayOfWeek: 'Tuesday',
        day: 'Tuesday', time: '3:10 PM', capacity: 8, filled: 9, available: -1, readyToOffer: false,
        enrollments: [{ ...row, enrollmentId: 'fixture-other', studentId: 'fixture-bravo', studentName: 'Sample Bravo', daysWaiting: 3,
          createdDate: '2026-11-19', waitingSince: '2026-11-19', age: null, birthMonth: null }] },
      { id: 'fixture-monday', name: 'Monday 4 PM Sample class', code: 'ID_01', status: 'Active: Current', dayOfWeek: 'Monday',
        day: 'Monday', time: '4:00 PM', capacity: 8, filled: 6, available: 2, readyToOffer: true,
        enrollments: [{ ...row, enrollmentId: 'fixture-trial', studentId: 'fixture-trial-student', studentName: 'Sample Trial',
          status: 'Trial', enrollmentStatus: 'Onboarding/Trial', startDate: '2026-11-16', daysWaiting: 6,
          createdDate: '2026-11-16', waitingSince: '2026-11-16' }, row] },
      { id: 'fixture-empty', name: 'Thursday 5 PM Open class', code: 'ID_12', status: 'Active: Current', dayOfWeek: 'Thursday',
        day: 'Thursday', time: '5:00 PM', capacity: 10, filled: 0, available: 10, readyToOffer: false, enrollments: [] },
    ] };
}
