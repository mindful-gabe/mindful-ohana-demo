import { familyIdOf } from './session.mjs';
// MADE-UP people for dev, tests and screenshots. Not real students. Never used in production (config refuses it).
const rid = (s) => ('recDemo' + s + 'X'.repeat(10)).slice(0, 17);

export const FIXTURE_CLASSES = [
  ['ID_01', 'Mon', '3:10pm', 'Mini Ninjas', 'ages 4-7', 3],
  ['ID_02', 'Mon', '4pm', 'Samurai Squad', 'ages 7-12', 0],
  ['ID_03', 'Mon', '5:05pm', 'Mini Ninjas', 'ages 4-7', 5],
  ['ID_04', 'Tue', '3:10pm', 'Mini Ninjas', 'ages 4-7', 2],
  ['ID_05', 'Tue', '4pm', 'Samurai Squad', 'ages 7-12', 4],
  ['ID_06', 'Tue', '5:05pm', 'Mini Ninjas', 'ages 4-7', 1],
  ['ID_07', 'Wed', '3:10pm', 'Mini Ninjas', 'ages 4-7', 6],
  ['ID_08', 'Wed', '4pm', 'Samurai Squad', 'ages 7-12', 2],
  ['ID_09', 'Wed', '5pm', 'Teen and Adult Class', 'ages 12+', 8],
  ['ID_10', 'Thu', '3:10pm', 'Mini Ninjas', 'ages 4-7', 0],
  ['ID_11', 'Thu', '4pm', 'Samurai Squad', 'ages 7-12', 3],
  ['ID_12', 'Thu', '5pm', 'Teen and Adult Class', 'ages 12+', 7],
].map(([code, day, time, title, ageGroup, spotsOpen]) => ({ id: rid('CLS' + code.replace('_', '')), code, name: `${day} ${time} ${title}`, title, day, time, ageGroup, spotsOpen }));
FIXTURE_CLASSES.push({ id: rid('CLSID99'), code: 'ID_99', name: 'Trial or Makeup', title: 'Trial or Makeup', day: null, time: null, ageGroup: null, spotsOpen: null });

const cls = (code) => FIXTURE_CLASSES.find((c) => c.code === code).id;

/** Attendance history ending the day before `endDate`, on the given weekdays (0=Sun). */
export function makeHistory(endDate, days, classCode, { weeks = 12, missEvery = 5 } = {}) {
  const out = [];
  const end = Date.parse(endDate + 'T12:00:00Z');
  let n = 0;
  for (let i = 1; i <= weeks * 7; i++) {
    const d = new Date(end - i * 86400_000);
    if (!days.includes(d.getUTCDay())) continue;
    n++;
    out.push({ date: d.toISOString().slice(0, 10), classId: cls(classCode), present: n % missEvery !== 0 });
  }
  return out;
}

export function familyFixture(today = '2026-11-18') {
  const students = [
    {
      id: rid('STUmia'),
      firstName: 'Mia',
      lastName: 'Meadow',
      photoUrl: '/family-demo/mia.svg',
      rank: 'White Belt, 3 Red Stripes',
      firstDay: '2024-08-12',
      classes60: 15,
      enrollments: [{ id: rid('ENRmia05'), classId: cls('ID_05'), status: 'Enrolled!', pauseStart: null, pauseEnd: null }],
      history: makeHistory(today, [2], 'ID_05'),
      record: { totalClasses: 214, promotions: [{ date: '2025-01-14', rank: 'White Belt, 4 Yellow Stripes' }, { date: '2025-08-19', rank: 'White Belt, 4 White Stripes' }, { date: '2026-10-06', rank: 'White Belt, 3 Red Stripes' }], awards: ['Mindful Warrior of the Month (Mar 2026)'], assistantHours: null, achievements: ['Perfect attendance, summer 2025'] },
    },
    {
      id: rid('STUkai'),
      firstName: 'Kai',
      lastName: 'Meadow',
      photoUrl: '/family-demo/kai.svg',
      rank: 'Gray-White Belt, 1 White Stripe',
      firstDay: '2023-01-09',
      classes60: 13,
      enrollments: [
        { id: rid('ENRkai08'), classId: cls('ID_08'), status: 'Enrolled!', pauseStart: null, pauseEnd: null },
        { id: rid('ENRkai11'), classId: cls('ID_11'), status: 'Enrolled!', pauseStart: null, pauseEnd: null },
      ],
      history: makeHistory(today, [3, 4], 'ID_08', { missEvery: 7 }),
      record: { totalClasses: 388, promotions: [{ date: '2024-02-01', rank: 'White Belt, 4 Gray Stripes' }, { date: '2024-06-12', rank: 'Gray-White Belt, 0 Stripes' }, { date: '2026-09-02', rank: 'Gray-White Belt, 1 White Stripe' }], awards: ['Kihei Kids Open 2025, silver'], assistantHours: 26, achievements: ['Junior assistant, Mini Ninjas (2026)'] },
    },
    {
      id: rid('STUnoa'),
      firstName: 'Noa',
      lastName: 'Silva',
      birthday: '1991-04-02', // adult student: never eligible for a kid account
      photoUrl: null,
      rank: 'Blue Belt, 2 Stripes',
      firstDay: '2025-11-03',
      classes60: 9,
      enrollments: [{ id: rid('ENRnoa09'), classId: cls('ID_09'), status: 'Enrolled!', pauseStart: null, pauseEnd: null }],
      history: makeHistory(today, [3], 'ID_09'),
    },
    ...[
      ['pua', 'Pualani', 'Marsh', 'Orange Belt, 2 White Stripes', '2022-03-07', 'ID_08'],
      ['ivo', 'Ivo', 'Ruiz', 'White Belt, 2 White Stripes', '2025-06-02', 'ID_04'],
      ['hana', 'Hana', 'Sato', 'Gray Belt, 3 Red Stripes', '2023-09-11', 'ID_05'],
      ['lucas', 'Lucas', 'Moreau', 'Blue Belt, 1 Stripe', '2024-01-08', 'ID_12'],
      ['ema', 'Ema', 'Kahale', 'Yellow-White Belt, 4 White Stripes', '2023-02-20', 'ID_11'],
    ].map(([k, first, last, rank, firstDay, code]) => ({ id: rid('STU' + k), firstName: first, lastName: last, photoUrl: null, rank, firstDay, classes60: 10, enrollments: [{ id: rid('ENR' + k), classId: cls(code), status: 'Enrolled!', pauseStart: null, pauseEnd: null }], history: k === 'ema' ? makeHistory(today, [4], 'ID_11', { weeks: 9, missEvery: 4 }) : [], record: {} })),
    { id: rid('STUother'), firstName: 'Other', lastName: 'Family', photoUrl: null, rank: null, firstDay: '2025-01-01', classes60: 2, enrollments: [], history: [] },
  ];
  const guardians = [
    { id: rid('GRDleilani'), firstName: 'Leilani', lastName: 'Meadow', email: 'leilani.demo@example.com', phone: '(808) 555-0142', studentIds: [rid('STUmia'), rid('STUkai')], smsPromos: true, smsSurveys: false },
    { id: rid('GRDnoa'), firstName: 'Noa', lastName: 'Silva', email: 'noa.demo@example.com', phone: '(808) 555-0199', studentIds: [rid('STUnoa')], smsPromos: false, smsSurveys: false },
    ...['pua', 'ivo', 'hana', 'lucas', 'ema'].map((k, i) => ({ id: rid('GRD' + k), firstName: ['Malia', 'Jordan', 'Yuki', 'Claire', 'Olin'][i], email: `${k}.demo@example.com`, phone: `(808) 555-${['0171', '0111', '0112', '0113', '0114'][i]}`, studentIds: [rid('STU' + k)], smsPromos: false, smsSurveys: false })),
    // Ema's tūtū: email only (no mobile phone, no Gmail), non-paying guardian (Olin pays for Ema's membership).
    { id: rid('GRDmele'), firstName: 'Mele', email: 'mele.tutu@example.com', phone: null, studentIds: [rid('STUema')], smsPromos: false, smsSurveys: false, paysBilling: false },
    { id: rid('GRDother'), firstName: 'Other', email: 'other.demo@example.com', phone: '(808) 555-0177', studentIds: [rid('STUother')], smsPromos: false, smsSurveys: false },
  ];
  return { guardians, students, classes: FIXTURE_CLASSES };
}

/** Made-up opt-in sharing for the community screenshots/tests (default for everyone else is NOTHING). */
export function communitySeed(secret) {
  const fam = (g) => familyIdOf([rid(g)], secret);
  return [
    [rid('STUpua'), fam('GRDpua'), { name: 'full', photo: false, classAndRank: true, recommend: true, reviewUrl: 'https://g.page/r/demo-review' }],
    [rid('STUivo'), fam('GRDivo'), { name: 'initial', photo: false, classAndRank: true, recommend: false, reviewUrl: null }],
    [rid('STUhana'), fam('GRDhana'), { name: 'full', photo: false, classAndRank: true, recommend: true, reviewUrl: null }],
    [rid('STUlucas'), fam('GRDlucas'), { name: 'initial', photo: false, classAndRank: false, recommend: true, reviewUrl: null }],
    [rid('STUema'), fam('GRDema'), { name: 'full', photo: false, classAndRank: true, recommend: false, reviewUrl: null }],
  ];
}
