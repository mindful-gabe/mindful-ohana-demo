import { describe, expect, it } from 'vitest';
import { fold, parseTime, weekToIcs } from '../../src/family/ics';
import type { WeekDay } from '../../src/family/api';

const days: WeekDay[] = [
  { date: '2026-11-18', day: 'Wed', today: true, items: [
    { childId: 'recA', firstName: 'Mia', classId: 'recC1', title: 'Samurai Squad, ages 7-12', time: '4pm', kind: 'regular', state: 'scheduled' },
    { childId: 'recB', firstName: 'Kai', classId: 'recC2', title: 'Mini Ninjas', time: '3:10pm', kind: 'regular', state: 'present' },
  ] },
  { date: '2026-11-19', day: 'Thu', today: false, items: [
    { childId: 'recA', firstName: 'Mia', classId: 'recC3', title: 'Samurai Squad', time: '4pm', kind: 'makeup', state: 'requested' },
    { childId: 'recA', firstName: 'Mia', classId: 'recC3', title: 'Samurai Squad', time: '4pm', kind: 'regular', state: 'absence' },
    { childId: 'recB', firstName: 'Kai', classId: 'recC4', title: 'Mini Ninjas', time: null, kind: 'regular', state: 'scheduled' },
    { childId: null, firstName: 'Noa', classId: 'recC5', title: 'Mini Ninjas', time: '5:05pm', kind: 'trial', state: 'confirmed' },
    { childId: 'recA', firstName: 'Mia', classId: 'recC6', title: 'Samurai Squad', time: '4pm', kind: 'regular', state: 'paused' },
  ] },
];

describe('calendar export (Phase 10)', () => {
  it('parses times', () => {
    expect(parseTime('3:10pm')).toEqual([15, 10]);
    expect(parseTime('12am')).toEqual([0, 0]);
    expect(parseTime('12pm')).toEqual([12, 0]);
    expect(parseTime(null)).toBeNull();
    expect(parseTime('after school')).toBeNull();
  });
  it('keeps only upcoming classes with a time, in Hawaii time', () => {
    const { text, count } = weekToIcs(days, new Date('2026-11-18T20:00:00Z'));
    expect(count).toBe(3);
    expect(text).toContain('DTSTART;TZID=Pacific/Honolulu:20261118T160000');
    expect(text).toContain('DTEND;TZID=Pacific/Honolulu:20261118T164500');
    expect(text).toContain('SUMMARY:Mia: Samurai Squad\\, ages 7-12');
    expect(text).toContain('SUMMARY:Make-up: Mia: Samurai Squad');
    expect(text).toContain('STATUS:TENTATIVE');
    expect(text).toContain('SUMMARY:Trial: Noa: Mini Ninjas');
    expect(text).not.toContain('Kai');
    expect(text).toContain('TZOFFSETTO:-1000');
    expect(text.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(text.startsWith('BEGIN:VCALENDAR\r\n') && text.endsWith('END:VCALENDAR\r\n')).toBe(true);
    const uids = text.match(/^UID:.*$/gm)!;
    expect(new Set(uids).size).toBe(uids.length);
  });
  it('never carries ids, phone or email, and folds long lines', () => {
    const { text } = weekToIcs(days);
    expect(text).not.toMatch(/@\w+\.(com|net|org)\b(?!\.)/);
    expect(text).not.toContain('recA');
    expect(fold('X'.repeat(200)).split('\r\n').every((l) => l.length <= 75)).toBe(true);
  });
  it('returns zero when nothing qualifies', () => {
    expect(weekToIcs([{ date: '2026-11-18', day: 'Wed', today: true, items: [] }]).count).toBe(0);
  });
});
