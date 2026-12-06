// Contractor app part 4 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): a coach's own upcoming classes & profile card.
// Verifies pure matching & schedule building (pauses, closures, cover rows, own time off, student-row exclusion),
// personal passcode isolation between coaches, zero writes / zero outbound network, no attendance_code or contact reads,
// and LIVE flag-off 404 behavior. Synthetic names and PINs only.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID, PROFILES } from '../server/config.mjs';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { GEN_ENR } from '../server/rollingAttendance.mjs';
// @ts-expect-error plain .mjs
import { F, SF, STU } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs
import { RET_STU } from '../server/retention.mjs';
// @ts-expect-error plain .mjs
import { buildContractorClasses, isStaffEnrollment, matchStaffProfile, STAFF_PROFILE_FIELDS, staffProfileOf, staffRoleLabel } from '../server/contractorClasses.mjs';

const T0 = Date.parse('2026-12-07T20:00:00Z'); // Monday 2026-12-07 10:00 HST (Christmas Dec 25 falls inside 28-day window)
const ADMIN = '739182';
const SECRET = 's'.repeat(48);

const REC_SAM = 'recDemoKMZAOvoWEG';
const REC_MILO = 'recDemorjiYSGjREi';
const REC_JR = 'recDemolJZaYTSOXf';
const CLS_MON4 = 'recDemozoQMQlVfQd';
const CLS_WED3 = 'recDemofxHOcrAdyu';
const CLS_FRI4 = 'recDemoVDqAnhtOgD';
const CLS_TUE4 = 'recDemoEbvkosCOAi';

function mkEnrollment(id: string, studentId: string, classId: string, status: string, detail: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    fields: {
      [GEN_ENR.student]: [studentId],
      [GEN_ENR.classLink]: [classId],
      [GEN_ENR.status]: status,
      [GEN_ENR.defaultDetail]: detail,
      ...extra,
    },
  };
}

function mkClassMap() {
  return new Map([
    [CLS_MON4, { id: CLS_MON4, name: 'Mon 4:00pm Samurai Squad', simpleName: '#02_Mon_4pm', day: 'Monday', active: 'Active', durationMinutes: 55 }],
    [CLS_WED3, { id: CLS_WED3, name: 'Wed 3:10pm Mini Ninjas', simpleName: '#05_Wed_3pm', day: 'Wednesday', active: 'Active', durationMinutes: 45 }],
    [CLS_FRI4, { id: CLS_FRI4, name: 'Fri 4:00pm Samurai Squad', simpleName: '#10_Fri_4pm', day: 'Friday', active: 'Active', durationMinutes: 55 }],
    [CLS_TUE4, { id: CLS_TUE4, name: 'Tue 4:00pm Samurai Squad', simpleName: '#04_Tue_4pm', day: 'Tuesday', active: 'Active', durationMinutes: 55 }],
  ]);
}

function setup(env: Record<string, string> = {}) {
  const e: Record<string, string> = {
    AIRTABLE_PAT: 'patFAKEcc.' + 'a'.repeat(64),
    SESSION_SECRET: SECRET,
    MIMA_STUDIO_PIN_HASH: hashPin('4719'),
    MIMA_COACH_PIN_HASH: hashPin('5826'),
    MIMA_ADMIN_PIN_HASH: hashPin(ADMIN),
    MIMA_LOCAL_HARNESS: '1',
    AIRTABLE_PROFILE: 'test',
    AIRTABLE_BASE_ID: PROFILES.test.baseId,
    ...env,
  };
  const cfg = loadSecureConfig(e);
  const fetchImpl = async () => {
    throw new Error('contractor-classes must not make unmocked outbound calls');
  };

  const enrollments = [
    mkEnrollment('recENR0000000001', REC_SAM, CLS_MON4, 'Coach', 'Coach'),
    mkEnrollment('recENR0000000002', REC_SAM, CLS_FRI4, 'Assistant', 'Assisting'),
    mkEnrollment('recENR0000000003', REC_SAM, CLS_TUE4, 'Enrolled!', 'Regular'), // student enrollment -> excluded!
    mkEnrollment('recENR0000000004', REC_MILO, CLS_WED3, 'Coach', 'Coach'),
  ];
  const profilesById = new Map([
    [
      REC_SAM,
      {
        id: REC_SAM,
        name: 'Coach Sam Rivera',
        firstName: 'Sam',
        photos: [{ id: 'attSam1', url: 'https://example.invalid/sam.jpg', filename: 'sam.jpg' }],
        rank: 'Purple Belt - 2 Stripes',
        startedOn: '2024-03-10',
      },
    ],
    [
      REC_MILO,
      {
        id: REC_MILO,
        name: 'Milo Hartwell',
        firstName: 'Milo',
        photos: [{ id: 'attEvan1', url: 'https://example.invalid/milo.jpg', filename: 'milo.jpg' }],
        rank: 'Brown Belt - 1 Stripe',
        startedOn: '2023-06-01',
      },
    ],
  ]);

  const upcomingRows = [
    {
      id: 'recCA00000000001',
      fields: {
        [F.student]: [REC_SAM],
        [F.classLink]: [CLS_WED3],
        [F.date]: '2026-12-09',
        [F.detail]: 'Assisting',
      },
    },
    {
      id: 'recCA00000000002',
      fields: {
        [F.student]: [REC_MILO],
        [F.classLink]: [CLS_FRI4],
        [F.date]: '2026-12-11',
        [F.detail]: 'Coach',
      },
    },
  ];

  const clientCalls: string[] = [];
  const client = {
    fields: cfg.fields,
    generatorEnrollments: vi.fn(async () => {
      clientCalls.push('generatorEnrollments');
      return { records: enrollments, complete: true };
    }),
    staffProfiles: vi.fn(async (ids: string[]) => {
      clientCalls.push('staffProfiles');
      return ids.map((id) => profilesById.get(id)).filter(Boolean);
    }),
    upcomingStudentRows: vi.fn(async (fragment: string) => {
      clientCalls.push(`upcomingStudentRows:${fragment}`);
      return {
        records: upcomingRows.filter((r) => {
          const sid = (r.fields[F.student] as string[])[0];
          const p = profilesById.get(sid);
          return p && p.name.includes(fragment);
        }),
        complete: true,
      };
    }),
    clockClassInfo: vi.fn(async (ids: string[]) => {
      clientCalls.push('clockClassInfo');
      const all = mkClassMap();
      const out = new Map();
      for (const id of ids) if (all.has(id)) out.set(id, all.get(id));
      return out;
    }),
  };

  const baseStore = memoryStore();
  let writes = 0;
  const store = {
    get: (k: string) => baseStore.get(k),
    set: (k: string, v: unknown) => {
      writes++;
      return baseStore.set(k, v);
    },
  };
  const h = createSecureHandler(cfg, { client: client as never, store, now: () => T0, fetchImpl: fetchImpl as never, log: () => {} });
  const tok = (role: string, sub?: string) => signSession({ role, gymId: cfg.gymId, now: T0, ...(sub ? { sub } : {}) }, SECRET).token;
  const req = async (path: string, o: { method?: string; body?: unknown; coach?: string | null; personal?: string | null } = {}) => {
    const r = await h(
      new Request(`http://x.test${path}`, {
        method: o.method || 'GET',
        headers: {
          Origin: 'http://x.test',
          Authorization: `Bearer ${tok('device')}`,
          ...(o.coach === null ? {} : { 'X-Coach-Token': o.coach ?? tok('coach') }),
          ...(o.personal ? { 'X-Reviewer-Token': o.personal } : {}),
          ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      })
    );
    const text = await r.text();
    return { status: r.status, json: text ? JSON.parse(text) : null };
  };
  return { cfg, store, req, tok, client, clientCalls, getWrites: () => writes, resetWrites: () => { writes = 0; } };
}

async function addCoach(s: ReturnType<typeof setup>, key: string, first: string, pin: string) {
  expect(
    (
      await s.req('/api/admin/coaches', {
        method: 'POST',
        coach: s.tok('admin'),
        body: { action: 'save', key, first, title: 'Coach', newPin: pin, confirmPin: pin, currentAdminPin: ADMIN },
      })
    ).status
  ).toBe(200);
}

async function signIn(s: ReturnType<typeof setup>, key: string, pin: string) {
  const r = await s.req('/api/review/auth', { method: 'POST', body: { reviewer: key, pin } });
  expect(r.status).toBe(200);
  return r.json.token as string;
}

describe('contractorClasses (unit)', () => {
  it('recognizes staff enrollments and roles while ignoring regular student enrollments', () => {
    expect(isStaffEnrollment('Head Coach', 'Coach')).toBe(true);
    expect(isStaffEnrollment('Junior Assistant', 'Assisting')).toBe(true);
    expect(isStaffEnrollment('Enrolled!', 'Assisting')).toBe(true);
    expect(isStaffEnrollment('Enrolled!', 'Regular')).toBe(false);
    expect(isStaffEnrollment('Parent Enrollment', 'Regular')).toBe(false);

    expect(staffRoleLabel('Head Coach', 'Coach')).toBe('Head Coach');
    expect(staffRoleLabel('Junior Assistant', 'Assisting')).toBe('Junior Assistant');
    expect(staffRoleLabel('Assistant Coach', 'Assisting')).toBe('Assistant Coach');
    expect(staffRoleLabel('Enrolled!', 'Assisting')).toBe('Assistant');
    expect(staffRoleLabel('Coach', 'Coach')).toBe('Coach');
  });

  it('extracts only safe display fields in staffProfileOf and never leaks contact fields or attendance_code', () => {
    const fieldVals = Object.values(STAFF_PROFILE_FIELDS);
    expect(fieldVals).not.toContain('fldDemoDlyHcBZZkA'); // attendance_code
    const rec = {
      id: REC_SAM,
      fields: {
        [SF.name]: 'Coach Sam Rivera',
        [SF.first]: 'Sam',
        [SF.photo]: [
          { id: 'old', url: 'https://example.invalid/old.jpg', filename: 'old.jpg' },
          { id: 'new', url: 'https://example.invalid/new.jpg', filename: 'new.jpg' },
        ],
        [RET_STU.rank]: 'Purple Belt',
        [STU.firstDayCurrent]: ['2024-03-10'],
        phone: '202-555-0199',
        email: 'sam@example.invalid',
      },
    };
    const p = staffProfileOf(rec);
    expect(p).toEqual({
      id: REC_SAM,
      name: 'Coach Sam Rivera',
      firstName: 'Sam',
      photos: [{ id: 'new', url: 'https://example.invalid/new.jpg', filename: 'new.jpg' }],
      rank: 'Purple Belt',
      startedOn: '2024-03-10',
    });
    expect(JSON.stringify(p)).not.toContain('202-555-0199');
    expect(JSON.stringify(p)).not.toContain('example.invalid/old');
    expect(JSON.stringify(p)).not.toContain('sam@example.invalid');
  });

  it('matches staff profiles deterministically by staffId, payName, or unique first name, and refuses ambiguous matches', () => {
    const profiles = [
      { id: REC_SAM, name: 'Coach Sam Rivera', firstName: 'Sam', photos: [], rank: null, startedOn: null },
      { id: REC_MILO, name: 'Milo Hartwell', firstName: 'Milo', photos: [], rank: null, startedOn: null },
    ];
    expect(matchStaffProfile({ key: 'sam', first: 'Sam', staffId: REC_SAM }, null, profiles)?.id).toBe(REC_SAM);
    expect(matchStaffProfile({ key: 'sam', first: 'Sam' }, 'Sam Rivera', profiles)?.id).toBe(REC_SAM);
    expect(matchStaffProfile({ key: 'milo', first: 'Milo' }, null, profiles)?.id).toBe(REC_MILO);

    const ambiguous = [
      { id: REC_SAM, name: 'Sam Rivera', firstName: 'Sam', photos: [], rank: null, startedOn: null },
      { id: REC_JR, name: 'Sam Kona', firstName: 'Sam', photos: [], rank: null, startedOn: null },
    ];
    expect(matchStaffProfile({ key: 'sam', first: 'Sam' }, null, ambiguous)).toBeNull();
    // Exact payName disambiguates cleanly
    expect(matchStaffProfile({ key: 'sam', first: 'Sam' }, 'Sam Kona', ambiguous)?.id).toBe(REC_JR);
  });

  it('builds upcoming classes respecting pauses (resuming after pauseEnds), holidays, cover rows, and active time off', () => {
    const res = buildContractorClasses({
      coach: { key: 'sam', first: 'Sam', title: 'Coach' },
      profile: {
        id: REC_SAM,
        name: 'Coach Sam Rivera',
        firstName: 'Sam',
        photos: [{ id: 'p1', url: 'https://example.invalid/sam.jpg' }],
        rank: 'Purple Belt',
        startedOn: '2024-03-10',
      },
      enrollments: [
        // Paused after Dec 7, back Dec 21 -> Dec 7 scheduled, Dec 14 paused, Dec 21 scheduled, Dec 28 scheduled
        mkEnrollment('recE1', REC_SAM, CLS_MON4, 'Coach', 'Coach', {
          [GEN_ENR.pauseStarts]: '2026-12-07',
          [GEN_ENR.pauseEnds]: '2026-12-21',
        }),
        // Regular Friday class: Dec 11 time_off, Dec 18 scheduled, Dec 25 closed (Christmas Day), Jan 1 closed (New Year's Day)
        mkEnrollment('recE2', REC_SAM, CLS_FRI4, 'Assistant', 'Assisting'),
        // Own student enrollment: must NOT appear in coaching schedule
        mkEnrollment('recE3', REC_SAM, CLS_TUE4, 'Enrolled!', 'Regular'),
        // Another coach's enrollment: must NOT appear
        mkEnrollment('recE4', REC_MILO, CLS_WED3, 'Coach', 'Coach'),
      ],
      classesById: mkClassMap(),
      upcomingRows: [
        // One-off cover on Wed Dec 9
        {
          id: 'recCover1',
          fields: {
            [F.student]: [REC_SAM],
            [F.classLink]: [CLS_WED3],
            [F.date]: '2026-12-09',
            [F.detail]: 'Assisting',
          },
        },
        // Own student row on Tue Dec 8: must NOT appear as cover
        {
          id: 'recStu1',
          fields: {
            [F.student]: [REC_SAM],
            [F.classLink]: [CLS_TUE4],
            [F.date]: '2026-12-08',
            [F.detail]: 'Regular',
          },
        },
      ],
      closures: [],
      timeOffNotes: [
        { id: 'to_active1234', from: '2026-12-11', to: '2026-12-11', note: 'family trip', withdrawnAt: null },
        { id: 'to_withdr1234', from: '2026-12-18', to: '2026-12-18', note: 'cancelled plan', withdrawnAt: '2026-12-06T00:00:00Z' },
      ],
      today: '2026-12-07',
      days: 28,
    });

    expect(res.matched).toBe(true);
    expect(res.profile.name).toBe('Sam Rivera'); // leading "Coach " stripped cleanly
    expect(res.weekly.map((w: { classId: string }) => w.classId)).toEqual([CLS_MON4, CLS_FRI4]);

    const byDate = new Map(res.upcoming.map((d: { date: string }) => [d.date, d]));
    expect((byDate.get('2026-12-07') as { items: { state: string }[] }).items[0].state).toBe('scheduled');
    expect((byDate.get('2026-12-08') as unknown)).toBeUndefined(); // student row ignored
    expect((byDate.get('2026-12-09') as { items: { source: string; state: string }[] }).items[0]).toMatchObject({
      source: 'cover',
      state: 'scheduled',
    });
    expect((byDate.get('2026-12-11') as { items: { state: string; timeOffNote: string }[] }).items[0]).toMatchObject({
      state: 'time_off',
      timeOffNote: 'family trip',
    });
    // Pause rule check: Dec 14 paused, Dec 21 resumed!
    expect((byDate.get('2026-12-14') as { items: { state: string }[] }).items[0].state).toBe('paused');
    expect((byDate.get('2026-12-21') as { items: { state: string }[] }).items[0].state).toBe('scheduled');
    // Withdrawn time off on Dec 18 does NOT block the class
    expect((byDate.get('2026-12-18') as { items: { state: string }[] }).items[0].state).toBe('scheduled');
    // Built-in Christmas & New Year's Day closures
    expect((byDate.get('2026-12-25') as { items: { state: string; closureTitle: string }[] }).items[0]).toMatchObject({
      state: 'closed',
      closureTitle: 'Christmas Day',
    });
    expect((byDate.get('2027-01-01') as { items: { state: string; closureTitle: string }[] }).items[0]).toMatchObject({
      state: 'closed',
      closureTitle: "New Year's Day",
    });

    expect(res.nextClass).toMatchObject({ date: '2026-12-07', isToday: true, classId: CLS_MON4 });
    expect(res.summary.timeOffAffectedClasses).toBe(1);
    expect(res.summary.closedClasses).toBe(2);
    expect(res.summary.thisWeekClasses).toBe(2); // Mon Dec 7 + Wed Dec 9 cover (Fri Dec 11 is time off)
  });
});

describe('GET /api/contractor/classes (server integration)', () => {
  it('enforces personal passcode, coach isolation, read-only guarantee, and flag-off 404 in LIVE', async () => {
    const s = setup();
    await addCoach(s, 'sam', 'Sam', '8142');
    await addCoach(s, 'milo', 'Milo', '9253');
    const samTok = await signIn(s, 'sam', '8142');
    const miloTok = await signIn(s, 'milo', '9253');

    // Save a time-off note for Sam only (should NOT affect Milo)
    expect(
      (
        await s.req('/api/contractor/timeoff', {
          method: 'POST',
          personal: samTok,
          body: { from: '2026-12-11', to: '2026-12-11', note: 'Sam private note' },
        })
      ).status
    ).toBe(200);

    // Reject shared coach session (no personal passcode), bad method, and query params
    expect((await s.req('/api/contractor/classes')).status).toBe(403);
    expect((await s.req('/api/contractor/classes', { method: 'POST', personal: samTok })).status).toBe(405);
    expect((await s.req('/api/contractor/classes?coach=milo', { personal: samTok })).status).toBe(400);

    s.resetWrites();

    // Sam sees only Sam's classes, cover row, photo, and Sam's time-off note
    const rSam = await s.req('/api/contractor/classes', { personal: samTok });
    expect(rSam.status).toBe(200);
    expect(rSam.json.matched).toBe(true);
    expect(rSam.json.profile.name).toBe('Sam Rivera');
    expect(rSam.json.profile.photos[0].url).toBe('https://example.invalid/sam.jpg');
    expect(rSam.json.weekly.map((w: { classId: string }) => w.classId)).toEqual([CLS_MON4, CLS_FRI4]);
    expect(rSam.json.summary.timeOffAffectedClasses).toBe(1);
    expect(JSON.stringify(rSam.json)).not.toContain('Milo Hartwell');

    // Milo sees only Milo's classes, Milo's cover row, Milo's photo, and ZERO of Sam's time off
    const rEvan = await s.req('/api/contractor/classes', { personal: miloTok });
    expect(rEvan.status).toBe(200);
    expect(rEvan.json.matched).toBe(true);
    expect(rEvan.json.profile.name).toBe('Milo Hartwell');
    expect(rEvan.json.profile.photos[0].url).toBe('https://example.invalid/milo.jpg');
    expect(rEvan.json.weekly.map((w: { classId: string }) => w.classId)).toEqual([CLS_WED3]);
    expect(rEvan.json.summary.timeOffAffectedClasses).toBe(0);
    expect(JSON.stringify(rEvan.json)).not.toContain('Sam Rivera');
    expect(JSON.stringify(rEvan.json)).not.toContain('Sam private note');

    // Strictly read-only: zero Blobs store writes during both GET calls
    expect(s.getWrites()).toBe(0);

    // Explicit flag off in TEST -> 404
    const offTest = setup({ MIMA_CONTRACTOR_APP: '0' });
    await addCoach(offTest, 'sam', 'Sam', '8142');
    const tokOff = await signIn(offTest, 'sam', '8142');
    expect((await offTest.req('/api/contractor/classes', { personal: tokOff })).status).toBe(404);

    // LIVE (production) profile defaults OFF -> 404
    const live = setup({ AIRTABLE_PROFILE: 'production', AIRTABLE_BASE_ID: LIVE_BASE_ID });
    await addCoach(live, 'sam', 'Sam', '8142');
    const tokLive = await signIn(live, 'sam', '8142');
    expect((await live.req('/api/contractor/classes', { personal: tokLive })).status).toBe(404);
  });
});
