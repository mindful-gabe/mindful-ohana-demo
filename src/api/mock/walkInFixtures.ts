// v1.9.6 demo: made-up "Added by hand" rows for the mock build and screenshots. Fictional families only.
import type { OfficeWalkIns } from '../contract';
import { addDays } from '../../domain/dates';

export function demoWalkIns(today: string): OfficeWalkIns {
  const d = (n: number) => addDays(today, n);
  const at = (n: number, hhmm: string) => `${d(n)}T${hhmm}:00.000Z`;
  return {
    today,
    days: 14,
    rows: [
      { id: 'recDemoHgYAyVlYeo', date: today, studentId: 'recDemouDKkLQxqPf', name: 'Nalu Meadow', classId: 'recDemoPpTFMcHkjl', detail: 'Make Up', present: true, absent: false, source: 'ipad', createdAt: at(0, '01:12') },
      { id: 'recDemowBWRxCjwrQ', date: today, studentId: 'recDemoYrtIfWvkAx', name: 'Mele Marsh', classId: 'recDemoUOjRyILfqd', detail: 'Make Up', present: true, absent: false, source: 'ipad', createdAt: at(0, '02:05') },
      { id: 'recDemoQGYdXqhQom', date: d(-1), studentId: null, name: 'Kai (sister of Lani)', classId: 'recDemoPpTFMcHkjl', detail: 'Drop In', present: true, absent: false, source: 'other', createdAt: at(-1, '03:40') },
      { id: 'recDemoWKBuoMKtqT', date: d(-2), studentId: 'recDemogMlBSfloJu', name: 'Ivo Pai', classId: 'recDemoXuuMgnWEfU', detail: 'Make Up', present: true, absent: false, source: 'ipad', createdAt: at(-2, '04:10') },
      { id: 'recDemoenSlsSHlYA', date: d(-3), studentId: 'recDemoXiNsOHLThG', name: 'Marlo Hale', classId: 'recDemoUOjRyILfqd', detail: 'Trial', present: true, absent: false, source: 'other', createdAt: at(-4, '22:30') },
      { id: 'recDemoltiiVvVgPG', date: d(-5), studentId: 'recDemoAdgjBoSCmV', name: 'Lani Moana', classId: 'recDemoXuuMgnWEfU', detail: 'Make Up', present: false, absent: true, source: 'ipad', createdAt: at(-5, '03:15') },
    ],
    students: [
      { id: 'recDemouDKkLQxqPf', name: 'Nalu Meadow', types: ['active prospect'], enrolled: false },
      { id: 'recDemoYrtIfWvkAx', name: 'Mele Marsh', types: ['active student'], enrolled: true },
      { id: 'recDemogMlBSfloJu', name: 'Ivo Pai', types: ['active student'], enrolled: true },
      { id: 'recDemoXiNsOHLThG', name: 'Marlo Hale', types: ['scheduled prospect - contact as scheduled'], enrolled: false },
      { id: 'recDemoAdgjBoSCmV', name: 'Lani Moana', types: ['active student'], enrolled: true },
    ],
    enrollments: [
      { id: 'recDemoCxTgtoEQJe', studentId: 'recDemoYrtIfWvkAx', classId: 'recDemoUOjRyILfqd', status: 'Enrolled!', firstDay: d(-200), lastDay: null, current: true },
      { id: 'recDemoTycbdjTYmj', studentId: 'recDemogMlBSfloJu', classId: 'recDemoPpTFMcHkjl', status: 'Enrolled!', firstDay: d(-90), lastDay: null, current: true },
      { id: 'recDemofHxylIKpmb', studentId: 'recDemoAdgjBoSCmV', classId: 'recDemoPpTFMcHkjl', status: 'Enrolled!', firstDay: d(-400), lastDay: null, current: true },
      { id: 'recDemoxTUSNZWsbj', studentId: 'recDemouDKkLQxqPf', classId: 'recDemoPpTFMcHkjl', status: 'Chose Not To Enroll', firstDay: d(-300), lastDay: d(-250), current: false },
    ],
    history: {
      recDemouDKkLQxqPf: [
        [d(-14), 'recDemoPpTFMcHkjl', 'Drop In', 0, 1, 0],
        [d(-7), 'recDemoPpTFMcHkjl', 'Trial', 0, 1, 0],
        [today, 'recDemoPpTFMcHkjl', 'Make Up', 1, 0, 0],
      ],
      recDemoYrtIfWvkAx: [
        [d(-7), 'recDemoUOjRyILfqd', '', 1, 0, 1],
        [d(-14), 'recDemoUOjRyILfqd', '', 1, 0, 1],
        [today, 'recDemoUOjRyILfqd', 'Make Up', 1, 0, 0],
      ],
      recDemogMlBSfloJu: [
        [d(-9), 'recDemoPpTFMcHkjl', '', 1, 0, 1],
        [d(-2), 'recDemoXuuMgnWEfU', 'Make Up', 1, 0, 0],
      ],
      recDemoXiNsOHLThG: [[d(-3), 'recDemoUOjRyILfqd', 'Trial', 1, 0, 0]],
      recDemoAdgjBoSCmV: [[d(-5), 'recDemoXuuMgnWEfU', 'Make Up', 0, 1, 0]],
    },
    classNames: { recDemoPpTFMcHkjl: 'Mon 3:10pm Mini Ninjas', recDemoUOjRyILfqd: 'Tue 4:15pm Kids Jiu-Jitsu', recDemoXuuMgnWEfU: 'Wed 5:30pm Samurai' },
    complete: true,
    readAt: new Date().toISOString(),
  };
}
