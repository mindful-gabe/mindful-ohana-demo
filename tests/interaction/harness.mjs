// Serve the built app and real attendance routes over a loopback-only fake Airtable.
import { writeFileSync } from 'node:fs';
import { startHarness } from '../../scripts/local-harness.mjs';
import { CLS, CLASSES_TABLE, F, GUARDIANS_TABLE, GUARDIAN_LINKS, NEW_GUARDIAN, SF, STUDENTS_TABLE } from '../../server/mapping.mjs';
import { hashPin } from '../../server/secure.mjs';
import { fixtureCoachPasscode, fixtureSharedCoachPasscode } from './coach-login-fixture.mjs';
import { origin, rosterTime, sampleAttendancePath, sampleStudent } from './fixture.mjs';

const url = new URL(origin);
const today = '2026-11-19';
const prior = '2026-11-17';
const names = [sampleStudent, 'Sample Kid Bravo', 'Sample Kid Cedar', 'Sample Kid Delta', 'Sample Kid Echo', 'Sample Kid Fern', 'Sample Kid Grove', 'Trial Kid Zulu'];
const details = ['Regular', 'Regular', 'Regular', 'Regular', 'Regular', 'Make Up', 'Regular', 'Trial'];
const studentId = (index) => `recDemoKid${String(index).padStart(7, '0')}`;
const guardianId = 'recDemoGuardian01';
const classes = [
  { id: 'recDemoClassThu01', date: today, name: 'ID_11 - Thu 4pm - Samurai Squad', weekday: 'Thursday' },
  { id: 'recDemoClassTue01', date: prior, name: 'ID_05 - Tue 4pm - Samurai Squad', weekday: 'Tuesday' },
];
const portrait = '/__interaction-portrait.svg';
writeFileSync('dist-netlify' + portrait, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#dcefff"/><circle cx="60" cy="44" r="24" fill="#326193"/><path d="M18 120a42 42 0 0 1 84 0" fill="#326193"/></svg>');

const fixture = {
  records: classes.flatMap((cls, day) => names.map((name, index) => ({
    id: day === 0 && index === 0 ? sampleAttendancePath.split('/').at(-1) : `recDemoMark${day}${String(index).padStart(5, '0')}`,
    fields: {
      [F.date]: cls.date, [F.classLink]: [cls.id], [F.className]: [cls.name],
      [F.student]: [studentId(index)], [F.studentName]: [name],
      [F.present]: index < 4, [F.absent]: index === 4,
      [F.detail]: details[index], [F.rank]: ['White Belt, 1 Stripe'],
      [F.photo]: index === 0 ? [{ id: 'attDemoPortrait01', url: new URL(portrait, origin).href }] : [],
    },
  }))),
  tables: {
    [CLASSES_TABLE]: classes.map((cls) => ({ id: cls.id, fields: { [CLS.name]: cls.name, [CLS.day]: cls.weekday, [CLS.active]: 'Active: Current' } })),
    [STUDENTS_TABLE]: names.map((name, index) => ({
      id: studentId(index),
      fields: { [SF.name]: name, [SF.first]: name.split(' ')[0], [SF.enrolled]: 'yes', [GUARDIAN_LINKS[0]]: [guardianId] },
    })),
    [GUARDIANS_TABLE]: [{
      id: guardianId,
      fields: { [NEW_GUARDIAN.first]: 'Sample', [NEW_GUARDIAN.last]: 'Guardian', [NEW_GUARDIAN.phone]: '+12025550100' },
    }],
  },
};

const authRoutes = new Set(['/api/auth', '/api/auth/coach', '/api/auth/open', '/api/auth/trusted', '/api/auth/coach-trusted', '/api/review/auth', '/api/session/refresh']);
const startedAt = Date.now();
globalThis.fetch = async () => { throw new Error('The interaction harness uses fixture transports only'); };
await startHarness({
  host: url.hostname,
  port: Number(url.port),
  profile: 'test',
  distDir: 'dist-netlify',
  envFile: null,
  pat: 'fixture-only',
  fixture,
  now: () => Date.parse(rosterTime) + Date.now() - startedAt,
  env: {
    // Exercise the shared-iPad flow where entering Coach Mode requires a second PIN.
    MIMA_SIGNIN_COACH_MODE: '0',
    // Suppress the Clock in dialog during interaction test sign-in.
    MIMA_PAYROLL_CLOCK: '0',
    // The Admin routes use the same synthetic session key in admin-fixture.mjs.
    SESSION_SECRET: 'r'.repeat(48),
    MIMA_STUDIO_PIN_HASH: hashPin('4719'),
    MIMA_COACH_PIN_HASH: hashPin(fixtureSharedCoachPasscode),
    MIMA_REVIEWER_GABE_PIN_HASH: hashPin(fixtureCoachPasscode),
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe',
  },
  allowMutation: (method, pathname) => (method === 'POST' && authRoutes.has(pathname)) ||
    (method === 'PATCH' && pathname === sampleAttendancePath),
});
