import { describe, expect, it } from 'vitest';
import { filterTrialsWaitlist, type TrialWaitlistClass } from '../src/admin/trialsWaitlistTypes';
import { waitlistReport } from './admin-waitlist.fixture';

const filters = { classId: '', day: '', status: '', readyOnly: false } as const;
function scheduled(id: string, day: string, time: string, name = 'Sample class'): TrialWaitlistClass {
  return { ...waitlistReport().classes[0], id, day, dayOfWeek: day, time, name, enrollments: [] };
}
const orderedIds = (classes: TrialWaitlistClass[]) => filterTrialsWaitlist(classes, filters).map((entry) => entry.id);

describe('Trials & waitlist schedule tie breaks', () => {
  it('orders tied waits Monday through Sunday even when times and names disagree', () => {
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const classes = days.map((day, index) => scheduled(day, day, index === 0 ? '11pm' : '1am', `Class ${7 - index}`));
    expect(orderedIds(classes.reverse())).toEqual(days);
  });

  it('orders by actual time rather than text or a time embedded in the class name', () => {
    const times = ['12am', '00:30', '9:05 AM', '10am', '12 PM', '4pm', '4:30 PM', '17:00', '11:59pm'];
    const classes = times.map((time) => scheduled(time, 'Monday', time, 'Friday 1 AM class'));
    expect(orderedIds(classes.reverse())).toEqual(times);
  });

  it.each([
    ['4pm', '16:00'],
    [' 4:30 PM ', '16:30'],
    ['4:05 pM', '16:05'],
    ['12 am', '00:00'],
    ['12:00PM', '12:00'],
    ['9', '09:00'],
  ])('treats %s and %s as the same time and breaks ties by name, then ID', (first, second) => {
    const classes = [
      { ...scheduled('b', 'Monday', first, 'Alpha'), code: 'ID_01' },
      { ...scheduled('c', 'Monday', first, 'Bravo'), code: 'ID_00' },
      { ...scheduled('a', 'Monday', second, 'Alpha'), code: 'ID_99' },
    ];
    expect(orderedIds(classes)).toEqual(['a', 'b', 'c']);
  });

  it.each(['', 'not recorded', '25:00', '16:99', '0pm', '13am'])('puts unknown or invalid time %j after known times on the same day', (time) => {
    expect(orderedIds([
      scheduled('unknown', 'Monday', time, 'Alpha'),
      scheduled('known', 'Monday', '23:59', 'Zulu'),
    ])).toEqual(['known', 'unknown']);
  });

  it('uses the day field when dayOfWeek is missing and puts unknown weekdays last', () => {
    expect(orderedIds([
      scheduled('unknown', '', '1am'),
      scheduled('sunday', 'Sunday', '1am'),
      { ...scheduled('monday', 'Monday', '4pm'), dayOfWeek: '' },
    ])).toEqual(['monday', 'sunday', 'unknown']);
  });

  it('keeps longest waits primary, orders enrollments first, and does not mutate the report', () => {
    const row = waitlistReport().classes[0].enrollments[0];
    const classes = [
      { ...scheduled('monday', 'Monday', '10am'), enrollments: [{ ...row, daysWaiting: 2 }] },
      { ...scheduled('friday', 'Friday', '4pm'), enrollments: [
        { ...row, enrollmentId: 'newer', daysWaiting: 1 },
        { ...row, enrollmentId: 'older', daysWaiting: 10 },
      ] },
    ];
    const original = JSON.stringify(classes);
    const result = filterTrialsWaitlist(classes, filters);
    expect(result.map((entry) => entry.id)).toEqual(['friday', 'monday']);
    expect(result[0].enrollments.map((entry) => entry.enrollmentId)).toEqual(['older', 'newer']);
    expect(JSON.stringify(classes)).toBe(original);
  });
});
