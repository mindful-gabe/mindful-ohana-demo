// v1.9.1: made-up retention data for the demo build and tests (no real families). Dates relative to today.
import { addDays, weekdayName } from '../../domain/dates';
import type { GuardiansInfo, RetentionEnrollment, RetentionEvent, RetentionStudent, RetentionStudents, RetentionWindow } from '../contract';

const CLASS = { mon: 'recDemogBIMOCOjbb', wed: 'recDemoGLcxuNxIMf', tue: 'recDemoNVKDGFhWTu' };
const LABEL: Record<string, string> = { [CLASS.mon]: 'Mon 3:10pm Mini Ninjas', [CLASS.wed]: 'Wed 4pm Samurai Squad', [CLASS.tue]: 'Tue 5pm Teen and Adult Class' };
const DAY: Record<string, string> = { [CLASS.mon]: 'Monday', [CLASS.wed]: 'Wednesday', [CLASS.tue]: 'Tuesday' };

interface Demo {
  s: Omit<RetentionStudent, 'active' | 'presents60'>;
  cls: string;
  /** attended(dayIndexAgo) for each scheduled class date (0 = today). */
  attended: (ago: number) => boolean;
  pause?: { start: number; end: number };
  makeups?: number[];
}

const stu = (id: string, name: string, over: Partial<Demo['s']> = {}): Demo['s'] => ({ id, name, firstName: name.split(' ')[0], gender: null, rank: null, age: '8yrs', lastPromotion: null, startedOn: null, ...over });

function demos(today: string): Demo[] {
  const d = (n: number) => addDays(today, n);
  return [
    { s: stu('recRETdemo000001', 'Leilani Kahale', { gender: 'Female', rank: 'Gray-White Belt, 2 Yellow Stripes', lastPromotion: d(-120), startedOn: d(-400), age: '7yrs' }), cls: CLASS.mon, attended: (a) => a > 20 },
    { s: stu('recRETdemo000002', 'Briar Fujii', { gender: 'Male', rank: 'White Belt, 3 Red Stripes', lastPromotion: d(-70), startedOn: d(-300), age: '9yrs' }), cls: CLASS.wed, attended: (a) => (a > 28 ? true : a % 14 === 0) },
    { s: stu('recRETdemo000003', 'Ava Lindqvist', { gender: 'Female', rank: 'White Belt, 4 Yellow Stripes', lastPromotion: d(-95), startedOn: d(-250), age: '6yrs' }), cls: CLASS.mon, attended: () => true },
    { s: stu('recRETdemo000004', 'Noa Peleke', { rank: 'Gray Belt, 1 White Stripe', lastPromotion: d(-60), startedOn: d(-500), age: '10yrs' }), cls: CLASS.wed, attended: (a) => a % 3 !== 0, pause: { start: -25, end: 5 } },
    { s: stu('recRETdemo000005', 'Marlo Moreno', { gender: 'Male', rank: 'White Belt, 1 Yellow Stripe', lastPromotion: d(-45), startedOn: d(-200), age: '8yrs' }), cls: CLASS.mon, attended: (a) => a % 2 === 0 || a < 10 },
    { s: stu('recRETdemo000006', 'Kai Sorensen', { gender: 'Male', rank: 'White Belt, 2 Yellow Stripes', lastPromotion: d(-150), startedOn: d(-420), age: '8yrs' }), cls: CLASS.wed, attended: (a) => a !== 7 },
    { s: stu('recRETdemo000007', 'Jordan Marsh', { gender: 'Female', rank: 'Blue Belt, 1 Stripe', lastPromotion: d(-210), startedOn: d(-900), age: '34yrs' }), cls: CLASS.tue, attended: (a) => a % 7 === 0 || a > 40 },
    { s: stu('recRETdemo000008', 'Mila Haole-Chang', { gender: 'Female', rank: 'White Belt, 0 Stripes', startedOn: d(-20), age: '5yrs' }), cls: CLASS.mon, attended: () => true },
  ];
}

/** Scheduled class dates for a weekday, from `from` through `to` (inclusive). */
function classDates(cls: string, from: string, to: string): string[] {
  const out: string[] = [];
  for (let x = from; x <= to; x = addDays(x, 1)) if (weekdayName(x) === DAY[cls]) out.push(x);
  return out;
}

export function demoRetentionStudents(today: string): RetentionStudents {
  const ds = demos(today);
  const enrollments: RetentionEnrollment[] = ds.map((x, i) => ({
    id: `recRETdemoEnr0${String(i + 1).padStart(2, '0')}`,
    studentId: x.s.id,
    classId: x.cls,
    className: LABEL[x.cls],
    status: x.pause ? 'Enrolled! - Paused' : 'Enrolled!',
    paused: !!x.pause,
    firstDay: x.s.startedOn,
    lastDay: null,
    pauseStart: x.pause ? addDays(today, x.pause.start) : null,
    pauseEnd: x.pause ? addDays(today, x.pause.end) : null,
    current: true,
  }));
  const w0 = demoRetentionWindow(today, 0);
  const w1 = demoRetentionWindow(today, 1);
  const students = ds.map((x) => {
    const ev = [...(w0.events[x.s.id] ?? []), ...(w1.events[x.s.id] ?? [])];
    return { ...x.s, active: true, presents60: ev.filter((e) => e[2] === 1).length };
  });
  return { today, students, enrollments, complete: true, windows: 6 };
}

export function demoRetentionWindow(today: string, w: number): RetentionWindow {
  const to = addDays(today, -30 * w);
  const from = addDays(today, -30 * w - 29);
  const presentOnly = w >= 2;
  const events: Record<string, RetentionEvent[]> = {};
  for (const x of demos(today)) {
    const start = x.s.startedOn && x.s.startedOn > from ? x.s.startedOn : from;
    for (const date of classDates(x.cls, start, to)) {
      const ago = -Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
      const paused = !!x.pause && ago <= -x.pause.start && ago >= -x.pause.end;
      const past = date < today;
      const present = !paused && past && x.attended(ago);
      if (presentOnly && !present) continue;
      if (!past && date === today) continue;
      (events[x.s.id] ||= []).push([date, paused ? 'p' : 'r', present ? 1 : 0, !present && !paused && past ? 1 : 0, x.cls]);
    }
  }
  return { w, from, to, presentOnly, events, complete: true };
}

export const DEMO_RETENTION_GUARDIANS: Record<string, GuardiansInfo['guardians'][number]> = {
  recRETdemo000001: { name: 'Pua Kahale', phone: '+18085550141' },
  recRETdemo000002: { name: 'Ken Fujii', phone: '+18085550142' },
  recRETdemo000004: { name: 'Aster Peleke', phone: '+18085550144' },
  recRETdemo000005: { name: 'Rosa Moreno', phone: '+18085550145' },
  recRETdemo000007: { name: 'Jordan Marsh', phone: '+18085550147' },
};
