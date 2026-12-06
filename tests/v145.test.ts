/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  aggregateRates,
  computeRate,
  formatClassTime,
  formatEnrollmentRateLine,
  formatMakeupBadge,
  formatRateCount,
  possibleClassDates,
  ratesForEnrollments,
  windowStart,
  windowEnd,
} from '../src/domain/attendanceRate';
import { directoryDisplayNames, shareExposesPhone } from '../src/domain/contactShare';
import { formatApproxTotal } from '../src/domain/enrollments';
import { clampPan, squareCropRect, SQUARE_PHOTO_SIZE, MIN_ZOOM, MAX_ZOOM } from '../src/photos/crop';
import { STORE_ITEMS, formatUsd, itemsInCategory } from '../src/domain/storeCatalog';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');


describe('attendance rate (possible classes and % cap)', () => {
  const today = '2026-11-14';

  it('windows from the later of enrollment start or 60 days ago, through today', () => {
    expect(windowStart(today, null)).toBe('2026-09-15');
    expect(windowStart(today, '2026-10-01')).toBe('2026-10-01');
    expect(windowStart(today, '2026-08-01')).toBe('2026-09-15');
    expect(windowEnd(today, null)).toBe(today);
    expect(windowEnd(today, '2026-11-20')).toBe(today);
    expect(windowEnd(today, '2026-11-01')).toBe('2026-11-01');
  });

  it('counts only the class weekday and excludes pauses and break weeks', () => {
    const dates = possibleClassDates(
      {
        dayOfWeek: 'Tuesday',
        firstDayOfClass: '2026-09-02',
        lastDayOfClass: null,
        pauses: [{ start: '2026-10-06', end: '2026-10-20' }],
      },
      today,
      [{ start: '2026-09-21', end: '2026-09-27' }],
    );
    expect(dates.every((d) => new Date(d + 'T12:00:00Z').getUTCDay() === 2)).toBe(true);
    expect(dates[0]).toBe('2026-09-15'); // 60 days ago is Sep 15, a Tuesday
    expect(dates).not.toContain('2026-09-22'); // break week
    expect(dates).not.toContain('2026-10-06');
    expect(dates).not.toContain('2026-10-13');
    expect(dates).toContain('2026-10-27');
    expect(dates.at(-1)).toBe('2026-11-10'); // last Tuesday on or before Nov 14
    // 60-day window Tuesdays minus 1 break + 2 pause Tuesdays (Oct 6, 13; Oct 20 is Tuesday and in pause)
    const allTue = possibleClassDates(
      { dayOfWeek: 'Tuesday', firstDayOfClass: '2026-09-02', lastDayOfClass: null, pauses: [] },
      today,
      [],
    );
    expect(allTue).toContain('2026-09-22');
    expect(allTue).toContain('2026-10-20');
    expect(dates.length).toBe(allTue.length - 1 - 3);
  });

  it('does not let make-ups add possible classes, caps % at 100, and formats Gabe’s example line', () => {
    const possible = Array.from({ length: 13 }, (_, i) => `2026-08-${String(i + 1).padStart(2, '0')}`);
    const attended = possible.slice(0, 12);
    const rate = computeRate({ possibleDates: possible, attendedDates: attended, makeups: 2, since: '2026-09-02' });
    expect(rate).toMatchObject({ percent: 92, attended: 12, possible: 13, makeups: 2 });
    expect(formatRateCount(rate)).toBe('12 of 13 classes');
    expect(formatMakeupBadge(rate.makeups)).toBe('+2 make-ups');
    expect(formatMakeupBadge(1)).toBe('+1 make-up');
    expect(formatMakeupBadge(0)).toBeNull();
    expect(formatClassTime('4:00')).toBe('4pm');
    expect(formatClassTime('3:10')).toBe('3:10pm');
    expect(
      formatEnrollmentRateLine({
        dayOfWeek: 'Tuesday',
        time: '4:00',
        className: 'Samurai Squad',
        attendanceRate: rate,
      }),
    ).toBe('Tue 4pm Samurai Squad: 92% (12 of 13) since Sep 2');

    const over = computeRate({ possibleDates: possible, attendedDates: [...possible, 'extra'], makeups: 0, since: null });
    expect(over.percent).toBe(100);
    expect(over.attended).toBe(13);
    expect(over.makeups).toBe(1);
    expect(computeRate({ possibleDates: [], attendedDates: [], makeups: 0, since: null }).percent).toBe(0);
  });

  it('attributes make-up visits separately from scheduled presents in overall rate', () => {
    const { perEnrollment, overall } = ratesForEnrollments(
      [
        {
          classId: 'samu-tue',
          className: 'Samurai Squad',
          dayOfWeek: 'Tuesday',
          time: '4:00',
          firstDayOfClass: '2026-10-01',
          lastDayOfClass: null,
          pauses: [],
        },
      ],
      '2026-10-27',
      [],
      [
        { date: '2026-10-06', classId: 'samu-tue', present: true, detail: 'Regular' },
        { date: '2026-10-13', classId: 'samu-tue', present: true, detail: 'Regular' },
        { date: '2026-10-20', classId: 'samu-tue', present: false, detail: 'Regular' },
        { date: '2026-10-27', classId: 'samu-tue', present: true, detail: 'Regular' },
        { date: '2026-10-08', classId: 'mini-thu', present: true, detail: 'Makeup' },
        { date: '2026-10-15', classId: 'mini-thu', present: true, detail: 'Make Up' },
      ],
    );
    // Tuesdays from Oct 1 to Oct 27: 6, 13, 20, 27 → 4 possible, 3 attended
    expect(perEnrollment[0].possible).toBe(4);
    expect(perEnrollment[0].attended).toBe(3);
    expect(perEnrollment[0].percent).toBe(75);
    expect(overall.makeups).toBe(2);
    // v1.7.7 (Gabe): make-ups attended fill missed classes in the all-classes rate (capped at 100%)
    expect(overall.attended).toBe(5);
    expect(overall.possible).toBe(4);
    expect(overall.percent).toBe(100);
    expect(aggregateRates(perEnrollment, 0).percent).toBe(75);
  });
});

describe('Approx. total, directory labels, crop, and store catalog', () => {
  it('formats the lifetime total as Approx. N and rounds to 10 from 20 up', () => {
    expect(formatApproxTotal(190)).toBe('Approx. 190');
    expect(formatApproxTotal(11)).toBe('Approx. 11');
    expect(formatApproxTotal(24)).toBe('Approx. 20');
    expect(formatApproxTotal(null)).toBe('—');
  });

  it('uses first names only, and a last initial only on a first-name collision', () => {
    const labels = directoryDisplayNames([
      { studentId: 'a', firstName: 'Maya', lastName: 'Okada' },
      { studentId: 'b', firstName: 'Maya', lastName: 'Ortiz' },
      { studentId: 'c', firstName: 'Leo', lastName: 'Chen' },
    ]);
    expect(labels.a).toBe('Maya O.');
    expect(labels.b).toBe('Maya O.');
    expect(labels.c).toBe('Leo');
    expect(
      shareExposesPhone({
        id: '1',
        fromStudentId: 'a',
        fromFirstName: 'Maya',
        toStudentId: 'c',
        toFirstName: 'Leo',
        classId: null,
        requestedAt: '',
        approvedBy: null,
        approvedAt: null,
        consentStatus: 'coach_approved',
        sharedPhone: '+18085550111',
      }),
    ).toBe(false);
    expect(
      shareExposesPhone({
        id: '1',
        fromStudentId: 'a',
        fromFirstName: 'Maya',
        toStudentId: 'c',
        toFirstName: 'Leo',
        classId: null,
        requestedAt: '',
        approvedBy: null,
        approvedAt: null,
        consentStatus: 'guardian_yes',
        sharedPhone: '+18085550111',
      }),
    ).toBe(true);
  });

  it('computes a square crop rect, clamps pan, and exports 800×800', () => {
    const r = squareCropRect(1600, 1000, 1, 0, 0);
    expect(r.size).toBe(1000);
    expect(r.x).toBe(300);
    expect(r.y).toBe(0);
    const zoomed = squareCropRect(1600, 1000, 2, 0, 0);
    expect(zoomed.size).toBe(500);
    const pan = clampPan(1600, 1000, 1, 9999, 9999);
    expect(pan.panX).toBe(300);
    expect(pan.panY).toBe(0);
    expect(SQUARE_PHOTO_SIZE).toBe(800);
    expect(MIN_ZOOM).toBe(1);
    expect(MAX_ZOOM).toBe(4);
  });

  it('uses Square catalog prices for gi rental and gis, and labels placeholders for belt, t-shirt, and Other', () => {
    const rental = itemsInCategory('uniform_rental')[0];
    const kids = STORE_ITEMS.find((i) => i.id === 'sq-gi-child-new');
    const adult = STORE_ITEMS.find((i) => i.id === 'sq-gi-adult-new');
    expect(rental).toMatchObject({ name: 'Gi Rental - 1 Month', priceCents: 4000, source: 'square' });
    expect(kids).toMatchObject({ name: 'Gi Child (New)', priceCents: 6900, source: 'square' });
    expect(adult).toMatchObject({ name: 'Gi Adult (New)', priceCents: 9900, source: 'square' });
    expect(formatUsd(4000)).toBe('$40');
    expect(formatUsd(6900)).toBe('$69');
    expect(itemsInCategory('belt')[0].source).toBe('placeholder');
    expect(itemsInCategory('tshirt')[0].source).toBe('placeholder');
    expect(itemsInCategory('other')[0]).toMatchObject({ source: 'placeholder', priceCents: null });
  });
});

describe('v1.4.5 UI wiring', () => {
  it('shares one StudentSection between Student view and the bottom of Coach view, with Purchase and share actions', () => {
    const section = read('src/ui/StudentSection.tsx');
    const details = read('src/ui/DetailViews.tsx');
    const coach = read('src/ui/CoachView.tsx');
    expect(section).toMatch(/Share My Contact Info/);
    expect(section).toMatch(/Purchase/);
    expect(section).toMatch(/formatApproxTotal/);
    expect(section).toMatch(/formatEnrollmentRateLine/);
    expect(section).toMatch(/overallAttendance/);
    expect(details).toMatch(/<StudentSection /);
    expect(coach).toMatch(/<StudentSection /);
    expect(coach).toMatch(/Student details/);
    expect((details + coach).split('<StudentSection').length - 1).toBe(2);
    expect(details).not.toMatch(/About \$\{/);
    expect(details).not.toMatch(/Approximate\. Not every class was logged/);
    expect(details).not.toMatch(/LATER FEATURE/);
  });

  it('restyles the clock-in gate and keeps Continue without clocking in plus the X', () => {
    const clock = read('src/ui/CoachClock.tsx');
    expect(clock).toMatch(/Coach Clock In Suggested/);
    expect(clock).not.toMatch(/Coach login required/);
    expect(clock).not.toMatch(/gate-coach__classes/);
    expect(clock).not.toMatch(/gate__lede/);
    expect(clock).toMatch(/Continue without clocking in/);
    expect(clock).toMatch(/class="gate__close"/);
  });
});
