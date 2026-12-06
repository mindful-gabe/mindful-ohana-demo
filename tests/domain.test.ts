import { describe, expect, it } from 'vitest';
import { GYMS, gymConfig, validateGymConfig } from '../src/config/gymConfig';
import { beltShapes, beltSlots, parseRankName, resolveBelt, splitRankText } from '../src/domain/belt';
import { cardBadge, classTimeMinutes, compareRows, presentCount, rosterCount, sortedRoster, upcomingClassId } from '../src/domain/roster';
import { displayName, resolveRole, roleFromStatus, ROLE_BADGES, type RosterRole } from '../src/domain/roles';
import {
  ADD_PICKER_MORE,
  ADD_PICKER_PRIMARY,
  DETAIL_OPTIONS,
  defaultAddDetail,
  isMakeupDetail,
  resolveDetail,
  usesAnyClassCount,
} from '../src/domain/attendanceDetail';
import { can, pinRoleFor } from '../src/domain/permissions';
import { computeRosterChanges, switchDestination, ENROLLMENT_STATUS, type NoticeEnrollment } from '../src/domain/notice';
import { prefillFromSearch, resolveNewStudentName, toE164, shortName } from '../src/domain/names';
import { addDays, dateMode, formatHeaderDate, formatShortDayNoComma, monthGrid, todayInStudioTz, zonedTimeToMs } from '../src/domain/dates';
import { enqueueOp, completeEntry, pendingPresent, syncStatus, type QueueEntry } from '../src/sync/queue';
import { sha256Hex } from '../src/lib/sha256';
import { quoDialUrl, quoMessageUrl } from '../src/lib/quo';

const belts = gymConfig.beltSystem;
const C = belts.stripeColors;

describe('gym config is data and validates', () => {
  it('MiMA config has no problems', () => {
    expect(validateGymConfig(GYMS.mima)).toEqual([]);
  });
  it('IBJJF proportions are the configured numbers', () => {
    const g = belts.geometry;
    expect([g.heightOfWidth, g.tipOfWidth, g.rankBarOfWidth, g.bodyOfWidth, g.stripeOfRankBar, g.centerStripeOfHeight]).toEqual([
      0.219, 0.112, 0.593, 0.294, 0.098, 0.28,
    ]);
  });
  it('catches a broken belt system', () => {
    const bad = structuredClone(GYMS.mima);
    bad.beltSystem.geometry.bodyOfWidth = 0.5;
    bad.beltSystem.belts.push({ key: 'pink', label: 'Pink', group: 'kids', body: 'pink', stripeCycle: ['blue'], next: 'nope' });
    expect(validateGymConfig(bad).length).toBeGreaterThanOrEqual(3);
  });
  it('the studio Quo line is set in config', () => {
    expect(gymConfig.quo.studioLine).toBe('+18085550185');
  });
});

describe('rank → belt (pure, tip-first replacement)', () => {
  it('parses live rank names', () => {
    expect(parseRankName('Gray-White Belt, 4 Red Stripes', belts)).toEqual({ beltKey: 'gray-white', stripeColor: 'red', count: 4, named: true });
    expect(parseRankName('White Belt, 1 Yellow Stripe', belts)).toEqual({ beltKey: 'white', stripeColor: 'yellow', count: 1, named: true });
    expect(parseRankName('Purple Belt, 0 Stripes', belts)).toEqual({ beltKey: 'purple', stripeColor: 'white', count: 0, named: false });
    expect(parseRankName('Grey/Black belt - two red stripes', belts)?.beltKey).toBe('gray-black');
    expect(parseRankName('Black Belt - 2nd Degree', belts)).toMatchObject({ beltKey: 'black', count: 2 });
    expect(parseRankName('Unranked', belts)).toBeNull();
    expect(parseRankName(null, belts)).toBeNull();
  });

  it('beltSlots follows the spec examples', () => {
    const white = ['yellow', 'white', 'red', 'gray'];
    expect(beltSlots({ cycle: white, stripeColor: 'yellow', count: 2 })).toEqual(['yellow', 'yellow', null, null]);
    // 4 yellow + 1 white → white, yellow, yellow, yellow
    expect(beltSlots({ cycle: white, stripeColor: 'white', count: 1 })).toEqual(['white', 'yellow', 'yellow', 'yellow']);
    // 2 white → white, white, yellow, yellow
    expect(beltSlots({ cycle: white, stripeColor: 'white', count: 2 })).toEqual(['white', 'white', 'yellow', 'yellow']);
    expect(beltSlots({ cycle: white, stripeColor: 'red', count: 1 })).toEqual(['red', 'white', 'white', 'white']);
    expect(beltSlots({ cycle: white, stripeColor: 'gray', count: 4 })).toEqual(['gray', 'gray', 'gray', 'gray']);
    expect(beltSlots({ cycle: ['white', 'red', 'yellow'], stripeColor: 'yellow', count: 2 })).toEqual(['yellow', 'yellow', 'red', 'red']);
    expect(beltSlots({ cycle: null, stripeColor: 'white', count: 3 })).toEqual(['white', 'white', 'white', null]);
  });

  it('resolves kids cycles from config', () => {
    expect(resolveBelt('White Belt, 1 Red Stripe', belts)!.slots).toEqual(['red', 'white', 'white', 'white']); // Olivia
    expect(resolveBelt('White Belt, 1 White Stripe', belts)!.slots).toEqual(['white', 'yellow', 'yellow', 'yellow']); // Aria
    expect(resolveBelt('Gray-White Belt, 4 Red Stripes', belts)!.slots).toEqual(['red', 'red', 'red', 'red']); // Kai
    expect(resolveBelt('Gray-White Belt, 4 Gray Stripes', belts)!.slots).toEqual(['gray', 'gray', 'gray', 'gray']); // Thea
    expect(resolveBelt('Gray-White Belt, 1 Red Stripe', belts)!.slots).toEqual(['red', 'white', 'white', 'white']);
    expect(resolveBelt('Gray Belt, 2 Gray Stripes', belts)!.slots).toEqual(['gray', 'gray', 'red', 'red']);
    expect(resolveBelt('Gray-Black Belt, 1 Yellow Stripe', belts)!.slots).toEqual(['yellow', 'red', 'red', 'red']);
  });

  it('adults: plain white stripes, no earlier cycle; red rank bar on black', () => {
    const blue = resolveBelt('Blue Belt, 2 Stripes', belts)!;
    expect(blue.slots).toEqual(['white', 'white', null, null]);
    expect(blue.rankBar).toBe(belts.rankBarColors.black);
    const black = resolveBelt('Black Belt, 2 Stripes', belts)!;
    expect(black.rankBar).toBe(belts.rankBarColors.red);
    expect(black.slotHex).toEqual([C.white, C.white, null, null]);
    expect(resolveBelt('White Belt, 3 Stripes', belts)!.slots).toEqual(['white', 'white', 'white', null]);
  });

  it('two-tone center stripe and light edges', () => {
    const gw = resolveBelt('Gray-White Belt, 0 Stripes', belts)!;
    expect(gw.body).toBe(belts.bodyColors.gray);
    expect(gw.center).toBe(belts.centerColors.white);
    expect(resolveBelt('White Belt, 0 Stripes', belts)!.bodyEdge).toBe(belts.edges.lightBodyEdge);
    expect(resolveBelt('Gray Belt, 1 Gray Stripe', belts)!.stripeEdge[0]).toBe(belts.edges.stripeEdge);
  });

  it('lays out IBJJF proportions, stripes from the tip, evenly spaced', () => {
    const r = resolveBelt('Gray-White Belt, 2 Red Stripes', belts)!;
    const { width, height, shapes } = beltShapes(r, belts.geometry);
    expect(width).toBe(1000);
    expect(height).toBeCloseTo(219, 5);
    const tip = shapes.find((s) => s.part === 'tip')!;
    const bar = shapes.find((s) => s.part === 'rankBar')!;
    const body = shapes.find((s) => s.part === 'body')!;
    expect(tip.w).toBeCloseTo(112, 5);
    expect(bar.x).toBeCloseTo(112, 5);
    expect(bar.w).toBeCloseTo(593, 5);
    expect(body.w).toBeCloseTo(295, 0);
    const centers = shapes.filter((s) => s.part === 'center');
    expect(centers).toHaveLength(2);
    expect(centers[0].h / height).toBeCloseTo(0.28, 5);
    expect(centers[0].y).toBeCloseTo((height - centers[0].h) / 2, 5);
    const stripes = shapes.filter((s) => s.part === 'stripe');
    expect(stripes.map((s) => s.slot)).toEqual([0, 1, 2, 3]);
    expect(stripes[0].w / bar.w).toBeCloseTo(0.098, 5);
    expect(stripes[0].fill).toBe(C.red);
    expect(stripes[2].fill).toBe(C.white);
    // slot 0 is nearest the tip; gaps are equal, including both ends
    const gaps = [stripes[0].x - bar.x, stripes[1].x - (stripes[0].x + stripes[0].w), bar.x + bar.w - (stripes[3].x + stripes[3].w)];
    expect(gaps[0]).toBeCloseTo(gaps[1], 5);
    expect(gaps[0]).toBeCloseTo(gaps[2], 5);
  });

  it('splits headline from stripes for display', () => {
    expect(splitRankText('Gray-White Belt, 4 Red Stripes')).toEqual({ headline: 'Gray-White Belt', sub: '4 Red Stripes' });
    expect(splitRankText('White Belt')).toEqual({ headline: 'White Belt', sub: undefined });
  });
});

describe('roles come from the enrollment only (Head Coach is the one gym setting)', () => {
  const settings = { headCoachStudentIds: ['gabe'] };
  it('enrollment decides; no per-person overrides', () => {
    expect(resolveRole({ studentId: 'gabe', attendanceDetail: 'Coach', enrollmentDefaultDetail: 'Coach' }, settings)).toBe('head_coach');
    expect(resolveRole({ studentId: 'milo', attendanceDetail: 'Regular', enrollmentDefaultDetail: 'Coach' }, settings)).toBe('coach');
    // Thea: whatever her enrollment says is what shows.
    expect(resolveRole({ studentId: 'thea', attendanceDetail: 'Coaching Staff', enrollmentDefaultDetail: 'Coaching Staff' }, settings)).toBe('coach');
    expect(resolveRole({ studentId: 'thea', attendanceDetail: 'Assistant', enrollmentDefaultDetail: 'Assistant' }, settings)).toBe('assistant');
    // Auntie Mary: an Assisting enrollment shows as Assistant; a Regular enrollment shows as a student.
    expect(resolveRole({ studentId: 'mary', attendanceDetail: 'Assisting', enrollmentDefaultDetail: 'Assisting' }, settings)).toBe('assistant');
    expect(resolveRole({ studentId: 'mary', attendanceDetail: 'Regular', enrollmentDefaultDetail: 'Regular', enrollmentStatus: 'Enrolled!' }, settings)).toBe('student');
    // The enrollment wins over today's row.
    expect(resolveRole({ studentId: 'kid', attendanceDetail: 'Assisting', enrollmentDefaultDetail: 'Regular', enrollmentStatus: 'Enrolled!' }, settings)).toBe('student');
    expect(resolveRole({ studentId: 'ivo', attendanceDetail: 'Regular', enrollmentDefaultDetail: 'Assisting' }, settings)).toBe('assistant');
  });
  it('v1.3 statuses: Assistant, Junior Assistant (own badge, after assistants), Parent Enrollment (student, no badge)', () => {
    expect(resolveRole({ studentId: 'thea', attendanceDetail: 'Regular', enrollmentStatus: 'Assistant', enrollmentDefaultDetail: 'Regular' }, settings)).toBe('assistant');
    expect(resolveRole({ studentId: 'aly', attendanceDetail: 'Assisting', enrollmentStatus: 'Junior Assistant', enrollmentDefaultDetail: 'Assisting' }, settings)).toBe('junior_assistant');
    expect(resolveRole({ studentId: 'mary', attendanceDetail: 'Regular', enrollmentStatus: 'Parent Enrollment', enrollmentDefaultDetail: 'Assisting' }, settings)).toBe('student');
    // Legacy "Assisting" still shows as a plain ASSISTANT.
    expect(resolveRole({ studentId: 'x', attendanceDetail: 'Regular', enrollmentStatus: 'Enrolled!', enrollmentDefaultDetail: 'Assisting' }, settings)).toBe('assistant');
    expect(roleFromStatus('Parent Enrollment')).toBe('student');
    expect(roleFromStatus('Junior Assistant')).toBe('junior_assistant');
    expect(roleFromStatus('Enrolled!')).toBeNull();
    expect(ROLE_BADGES.junior_assistant.label).toBe('JR ASSISTANT');
    expect(ROLE_BADGES.junior_assistant.bg).not.toBe(ROLE_BADGES.assistant.bg);
    const rows = [
      { studentName: 'Zoe Kid', attendanceDetail: 'Regular', present: false, role: 'student' as const },
      { studentName: 'Aly Jr', attendanceDetail: 'Assisting', present: false, role: 'junior_assistant' as const },
      { studentName: 'Mary Parent', attendanceDetail: 'Regular', present: true, role: 'student' as const },
      { studentName: 'Thea Brook', attendanceDetail: 'Assistant', present: false, role: 'assistant' as const },
      { studentName: 'Coach Gabe', attendanceDetail: 'Coach', present: false, role: 'head_coach' as const },
    ];
    expect(sortedRoster(rows).map((r) => r.role)).toEqual(['head_coach', 'assistant', 'junior_assistant', 'student', 'student']);
    expect(cardBadge(rows[1])!.label).toBe('JR ASSISTANT');
    expect(cardBadge(rows[2])).toBeNull();
    // Mary counts as a student; the Junior Assistant does not.
    expect(presentCount(rows)).toEqual({ present: 1, total: 2 });
    // The attendance_detail options exist too, so a row typed that way looks right.
    expect(resolveDetail('Junior Assistant').badge!.label).toBe('JR ASSISTANT');
    expect(resolveDetail('Parent Enrollment').treatment).toBe('none');
  });
  it('Head Coach setting only upgrades a coaching enrollment; enrollment "Head Coach" also works', () => {
    expect(resolveRole({ studentId: 'gabe', attendanceDetail: 'Regular', enrollmentDefaultDetail: 'Regular', enrollmentStatus: 'Enrolled!' }, settings)).toBe('student');
    expect(resolveRole({ studentId: 'someone', attendanceDetail: 'Coach', enrollmentDefaultDetail: 'Head Coach' }, settings)).toBe('head_coach');
  });
  it('no enrollment (added on the fly): today’s attendance_detail decides', () => {
    expect(resolveRole({ studentId: 'rebecca', attendanceDetail: 'Assisting' }, settings)).toBe('assistant');
    expect(resolveRole({ studentId: 'gabe', attendanceDetail: 'Coach' }, settings)).toBe('head_coach');
    expect(resolveRole({ studentId: 'kid', attendanceDetail: 'See Coach Note' }, settings)).toBe('student');
  });
  it('hides a "Coach " prefix when the badge carries the title', () => {
    expect(displayName('Coach Gabe', 'head_coach')).toBe('Gabe');
    expect(displayName('Coach Milo Hartwell', 'coach')).toBe('Milo Hartwell');
    expect(displayName('Coach Kid', 'student')).toBe('Coach Kid');
  });
});

describe('roster sort, badges, counts', () => {
  const r = (studentName: string, role: RosterRole, attendanceDetail: string | null, present = false) => ({
    studentName, role, attendanceDetail, present, firstName: null,
  });
  const rows = [
    r('Zoe Adams', 'student', 'Regular', true),
    r('Thea Brook', 'assistant', 'Coaching Staff', true),
    r('Coach Milo Hartwell', 'coach', 'Coach', true),
    r('Coach Gabe', 'head_coach', 'Coach', true),
    r('Owen Field', 'student', 'Make Up'),
    r('Aly Kano Piper', 'assistant', 'Assisting'),
    r('Theo Gone', 'student', 'Recently Withdrawn (Switched/Cancelled)', true),
  ];
  // v1.9.0: staff in the config's order (Gabe, Milo, Thea), then other staff A→Z; unranked students by first name.
  it('Head Coach, Coach, Assistants (config order, then A→Z), then students', () => {
    expect(sortedRoster(rows).map((x) => x.studentName)).toEqual([
      'Coach Gabe', 'Coach Milo Hartwell', 'Thea Brook', 'Aly Kano Piper', 'Owen Field', 'Zoe Adams',
    ]);
    expect(compareRows(r('Ana Z', 'student', null), r('Ben A', 'student', null))).toBeLessThan(0);
  });
  it('header counts students only', () => {
    expect(presentCount(rows)).toEqual({ present: 1, total: 2 });
  });
  it('badges: role for staff, detail for students, none for an Assisting row shown as a student', () => {
    expect(cardBadge(r('x', 'head_coach', 'Coach'))?.label).toBe('HEAD COACH');
    expect(cardBadge(r('x', 'assistant', 'Coaching Staff'))?.label).toBe('ASSISTANT');
    expect(cardBadge(r('x', 'student', 'Make Up'))?.label).toBe('MAKE-UP');
    expect(cardBadge(r('x', 'student', 'Assisting'))).toBeNull();
    expect(cardBadge(r('x', 'student', 'Regular'))).toBeNull();
  });
  it('60-day count: always a number; Regular = this enrollment; Make-up/Trial/Drop-in/staff = all classes', () => {
    const base = { presents60ThisEnrollment: 5, presents60AnyClass: 9 };
    expect(rosterCount({ ...base, role: 'student', attendanceDetail: 'Regular' })).toEqual({ value: 5, scope: 'thisEnrollment' });
    expect(rosterCount({ ...base, role: 'student', attendanceDetail: 'Make Up' })).toEqual({ value: 9, scope: 'anyClass' });
    expect(rosterCount({ ...base, role: 'student', attendanceDetail: 'di - drop-in' }).scope).toBe('anyClass');
    expect(rosterCount({ ...base, role: 'student', attendanceDetail: 'TRIAL' }).scope).toBe('anyClass');
    expect(rosterCount({ ...base, role: 'coach', attendanceDetail: 'Coach' }).value).toBe(9);
    expect(rosterCount({ role: 'student', attendanceDetail: 'Regular', presents60ThisEnrollment: 0, presents60AnyClass: 4 }).value).toBe(0);
    expect(rosterCount({ role: 'student', attendanceDetail: 'Regular', presents60ThisEnrollment: null, presents60AnyClass: null }).value).toBe(0);
    expect(usesAnyClassCount('Observing')).toBe(false);
  });
  it('tab times: 3:10 < 4:00 < 5:05, 9:00 am first', () => {
    const labels = ['5:05 Teen and Adult', '3:10 Mini Ninjas', '4:00 Samurai Squad', '9:00 Adults'];
    expect(labels.sort((a, b) => classTimeMinutes(a) - classTimeMinutes(b))[0]).toBe('9:00 Adults');
  });
});

describe('attendance_detail picker', () => {
  it('primary chips are the spec list; More holds the other live options only', () => {
    // t292 (Gabe t293u): only what the server allows; Assisting in the main row, Junior assistant first under More; no Coach.
    expect(ADD_PICKER_PRIMARY).toEqual(['Regular', 'Make Up', 'Trial', 'Drop In', 'Assisting', 'Observing', 'New To Class', 'See Coach Note']);
    expect(ADD_PICKER_MORE).toEqual(['Junior Assistant', 'Parent Enrollment']);
    for (const n of ADD_PICKER_MORE) {
      expect(n).not.toMatch(/deprecated|placeholder|zapier|chose not|withdrawn/i);
      expect(resolveDetail(n).treatment).not.toBe('hide');
    }
    expect(DETAIL_OPTIONS).toHaveLength(37); // v1.6.1 + Hidden by Coach; 34 live options + Junior Assistant and Parent Enrollment (t292: real IDs)
  });
  it('defaults', () => {
    expect(defaultAddDetail({ isNew: true })).toBe('Make Up');
    expect(isMakeupDetail('Make Up')).toBe(true);
    expect(isMakeupDetail('Makeup')).toBe(true);
    expect(isMakeupDetail('Trial')).toBe(false);
    expect(defaultAddDetail({ active: false })).toBe('Drop In');
    expect(defaultAddDetail({ active: true })).toBe('Make Up');
    expect(defaultAddDetail({ active: true, enrolledInThisClass: true })).toBe('Regular');
    expect(defaultAddDetail({ active: false, knownRole: 'assistant' })).toBe('Assisting');
  });
});

describe('permissions (role-based, parent reserved)', () => {
  it('device takes today; coach PIN for past edits and roster changes; admin for settings', () => {
    expect(can('device', 'takeTodayAttendance')).toBe(true);
    expect(can('device', 'editPastAttendance')).toBe(false);
    expect(pinRoleFor('editPastAttendance')).toBe('coach');
    expect(pinRoleFor('viewRosterChanges')).toBe('coach');
    expect(pinRoleFor('manageSettings')).toBe('admin');
    expect(can('admin', 'editPastAttendance')).toBe(true);
    expect(can('parent', 'takeTodayAttendance')).toBe(false);
    expect(gymConfig.pinPolicy.length).toBe(4);
    expect(gymConfig.pinPolicy.requireUniquePins).toBe(false);
  });
});

describe('dates', () => {
  it('today is Hawaii time; header and picker helpers', () => {
    expect(todayInStudioTz(new Date('2026-11-13T19:49:00Z'))).toBe('2026-11-13');
    expect(todayInStudioTz(new Date('2026-11-14T08:00:00Z'))).toBe('2026-11-13');
    expect(formatHeaderDate('2026-11-13')).toBe('Friday, November 13');
    expect(dateMode('2026-11-12', '2026-11-13')).toBe('past');
    expect(dateMode('2026-11-14', '2026-11-13')).toBe('future');
    expect(dateMode('2026-11-13', '2026-11-13')).toBe('today');
    const nov = monthGrid(2026, 10);
    expect(nov[0][0]).toBe('2026-11-01'); // Nov 1, 2026 is a Sunday
    expect(nov.flat().filter(Boolean)).toHaveLength(30);
    expect(nov.every((w) => w.length === 7)).toBe(true);
    expect(addDays('2026-11-13', 6)).toBe('2026-11-19');
    expect(formatShortDayNoComma('2026-11-19')).toBe('Thu Nov 19');
  });
});

describe('coach notice (roster changes)', () => {
  const today = '2026-11-12';
  const classes = new Map([
    ['thu', { id: 'thu', dayOfWeek: 'Thursday', label: '4:00 Samurai Squad' }],
    ['mon', { id: 'mon', dayOfWeek: 'Monday', label: '4:00 Samurai Squad' }],
    ['wed', { id: 'wed', dayOfWeek: 'Wednesday', label: '4:00 Samurai Squad' }],
  ]);
  const e = (id: string, studentId: string, classId: string, status: string, lastDayOfClass: string | null = null, notes: string | null = null): NoticeEnrollment => ({
    id, studentId, studentName: studentId, classId, status, lastDayOfClass, notesAboutEnrollment: notes,
  });
  it('matches the mockup copy', () => {
    const list = computeRosterChanges('thu', [
      e('1', 'Theo Ridge', 'thu', ENROLLMENT_STATUS.SWITCHING_SOON, '2026-11-19'),
      e('2', 'Theo Ridge', 'mon', 'Enrolled!'),
      e('3', 'Olive Meridian', 'thu', ENROLLMENT_STATUS.SWITCHING_SOON, '2026-11-19', 'Switching to 5:05 Teen and Adult after Nov 19.'),
      e('4', 'Leo Bellwood', 'thu', ENROLLMENT_STATUS.CANCELLING_SOON, '2026-11-26'),
      e('5', 'Quiet Kid', 'thu', 'Enrolled!'),
    ], classes, today);
    expect(list.map((x) => [x.studentName, x.change])).toEqual([
      ['Olive Meridian', 'Switching to 5:05 Teen and Adult'],
      ['Theo Ridge', 'Dropping Thursdays, last Thu Nov 19 (staying Mondays)'],
      ['Leo Bellwood', 'Leaving'],
    ]);
  });
  it('Left within 4 weeks; multiple staying days', () => {
    const list = computeRosterChanges('thu', [
      e('1', 'A', 'thu', 'Previously Enrolled', '2026-11-03'),
      e('2', 'B', 'thu', 'Previously Enrolled', '2026-10-01'),
      e('3', 'C', 'thu', ENROLLMENT_STATUS.CANCELLING_SOON, '2026-11-19'),
      e('4', 'C', 'mon', 'Enrolled!'),
      e('5', 'C', 'wed', 'Enrolled! - For Summer'),
    ], classes, today);
    expect(list.map((x) => `${x.studentName}: ${x.change}`)).toEqual([
      'A: Left',
      'C: Dropping Thursdays, last Thu Nov 19 (staying Mondays and Wednesdays)',
    ]);
  });
  it('parses a destination from notes', () => {
    expect(switchDestination('Switching to 5:05 Teen and Adult after Nov 19.')).toBe('5:05 Teen and Adult');
    expect(switchDestination('Mom asked about moving days')).toBeNull();
  });
});

describe('names', () => {
  it('prefill and new-student naming', () => {
    expect(prefillFromSearch('sarah jane de la cruz')).toEqual({ first: 'Sarah', last: 'Jane De La Cruz' });
    expect(resolveNewStudentName({ first: '', last: '', childNameUnknown: true, guardianName: 'Dana Kekumu' }).full).toBe('Child of Dana Kekumu');
    expect(resolveNewStudentName({ first: 'Mia', last: '', childNameUnknown: false, guardianName: 'Dana Kekumu' })).toEqual({
      first: 'Mia', last: 'Kekumu', full: 'Mia Kekumu', provisionalLastName: true,
    });
    expect(toE164('(808) 555-0142')).toBe('+18085550142');
    expect(shortName('Sarah', 'Mahoe')).toBe('Sarah M.');
  });
});

describe('write queue', () => {
  it('coalesces present/undo; keeps a newer value sent mid-flight; suggestions never coalesce', () => {
    let q: QueueEntry[] = [];
    q = enqueueOp(q, { kind: 'present', rowId: 'r1', value: true }, 1);
    const sent = q[0].version;
    q = enqueueOp(q, { kind: 'present', rowId: 'r1', value: false }, 2);
    q = completeEntry(q, 'present:r1', sent);
    expect(pendingPresent(q).get('r1')).toBe(false);
    const req = { classId: 'c', date: 'd', proposedDetail: 'Assisting', studentId: 's', newStudent: null, source: 'coach-view' as const, notes: '', clientRequestId: 'x' };
    q = enqueueOp(q, { kind: 'suggestion', requestId: 'a', request: req }, 3);
    q = enqueueOp(q, { kind: 'suggestion', requestId: 'b', request: req }, 4);
    expect(q.filter((e) => e.op.kind === 'suggestion')).toHaveLength(2);
    expect(syncStatus(q, false)).toEqual({ kind: 'offline', count: 3 });
  });
});

describe('misc', () => {
  it('sha256 vectors', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
  it('Quo deep links carry the studio line as `from`', () => {
    expect(quoDialUrl('(808) 555-0142')).toBe('openphone://dial?number=%2B18085550142&from=%2B18085550185');
    expect(quoMessageUrl('808-555-0142')).toBe('openphone://message?number=%2B18085550142&from=%2B18085550185');
  });
});

describe('v1.4: Enrollments.status option IDs in config', () => {
  it('the three role statuses carry their real Airtable option IDs', () => {
    expect(gymConfig.roster.enrollmentStatusRoles).toEqual([
      { status: 'Assistant', optionId: 'selDemoxCKnNWYoyo', role: 'assistant' },
      { status: 'Junior Assistant', optionId: 'selDemoJwkquZpJCp', role: 'junior_assistant' },
      { status: 'Parent Enrollment', optionId: 'selDemoGnmPGoVytv', role: 'student' },
    ]);
    expect(validateGymConfig(GYMS.mima)).toEqual([]);
  });
  it('a status resolves the same by name or by option ID', () => {
    expect(roleFromStatus('selDemoxCKnNWYoyo')).toBe('assistant');
    expect(roleFromStatus('selDemoJwkquZpJCp')).toBe('junior_assistant');
    expect(roleFromStatus('selDemoGnmPGoVytv')).toBe('student');
    expect(roleFromStatus(' junior assistant ')).toBe('junior_assistant');
    expect(resolveRole({ studentId: 'mary', attendanceDetail: 'Regular', enrollmentStatus: 'selDemoGnmPGoVytv', enrollmentDefaultDetail: 'Assisting' }, { headCoachStudentIds: [] })).toBe('student');
    expect(roleFromStatus('selXXXXXXXXXXXXXX')).toBeNull();
  });
  it('t292: the two v1.3 options carry their real attendance_detail IDs; Junior Assistant is pickable, Parent Enrollment is not a live pick', () => {
    const jr = DETAIL_OPTIONS.find((x) => x.name === 'Junior Assistant')!;
    const parent = DETAIL_OPTIONS.find((x) => x.name === 'Parent Enrollment')!;
    expect(jr.id).toBe('selDemomopAFeaGdj');
    expect(jr.selectable).toBe(true);
    expect(parent.id).toBe('selDemokdMorGHaln');
    expect(parent.selectable).toBe(false);
    expect(DETAIL_OPTIONS.some((x) => x.id.startsWith('TBD-'))).toBe(false);
  });
});

describe('v1.4: the roster opens on today’s next upcoming class', () => {
  const D14 = '2026-11-13';
  const startOf = (label: string) => {
    const m = classTimeMinutes(label);
    return zonedTimeToMs(D14, `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  };
  const classes: { id: string; label: string; ageGroup: string | null }[] = [
    { id: 'mini', label: '3:10 Mini Ninjas', ageGroup: 'Ages 4-7 · 45 Minute Class' },
    { id: 'samu', label: '4:00 Samurai Squad', ageGroup: 'Ages 7-12 · 55 Minute Class' },
    { id: 'teen', label: '5:05 Teen and Adult', ageGroup: 'Ages 12+ · 60 Minute Class' },
  ];
  const pick = (hhmm: string, list = classes) => upcomingClassId(list, zonedTimeToMs(D14, hhmm), startOf, 60);

  it('before the first class: the first class', () => {
    expect(pick('09:00')).toBe('mini');
    expect(pick('15:09')).toBe('mini');
  });
  it('a class in progress counts until it ends', () => {
    expect(pick('15:10')).toBe('mini');
    expect(pick('15:54')).toBe('mini');
    expect(pick('15:55')).toBe('samu'); // Mini Ninjas (45 min) just ended → next up
    expect(pick('16:54')).toBe('samu');
    expect(pick('16:55')).toBe('teen');
    expect(pick('18:04')).toBe('teen');
  });
  it('after the last class: the last class of the day', () => {
    expect(pick('18:05')).toBe('teen');
    expect(pick('23:00')).toBe('teen');
  });
  it('no classes → null (the caller keeps its current behavior)', () => {
    expect(pick('15:00', [])).toBeNull();
  });
  it('order in the list does not matter; ties keep the list order; unknown length uses the default', () => {
    expect(pick('16:10', [...classes].reverse())).toBe('samu');
    const tue = [...classes, { id: 'mini505', label: '5:05 Mini Ninjas', ageGroup: null }];
    expect(pick('17:00', tue)).toBe('teen');
    expect(pick('18:05', [{ id: 'a', label: '5:05 Teen and Adult', ageGroup: 'x' }, { id: 'b', label: '5:05 Mini Ninjas', ageGroup: null }])).toBe('b');
    expect(pick('18:04', [{ id: 'b', label: '5:05 Mini Ninjas', ageGroup: null }])).toBe('b');
  });
});
