import type { EnrollmentDirectoryRow } from '../../admin/enrollmentDirectoryTypes';
import { countsTowardSpots, enrollmentStatusGroup } from '../../admin/enrollmentStatus';
import { validReportRange, type AttendanceReportRow } from '../../admin/reportTypes';
import { addDays, todayInStudioTz } from '../../domain/dates';
import type { StudentDirectoryRow } from '../../admin/studentDirectoryTypes';
import type { AdminBilling, AdminClass, AdminDayRoster, AdminMembership, AdminStudent } from '../../admin/types';
import { ensureDate, type MockClass, type MockState, type MockStudent } from './fixtures';

const className = (cls: MockClass) => `${cls.dayOfWeek.slice(0, 3)} ${cls.time}pm ${cls.program}`;

/** Project the attendance adapter's fixture state into Admin's read models. */
export function readAdminFixtures(path: string, state: MockState): unknown {
  const [resource, query] = path.split('?', 2);
  if (resource.endsWith('/status')) {
    return { enabled: ['admin-declutter/status', 'admin-sidebar/status', 'do-today/status'].includes(resource) };
  }
  if (resource === 'square') return {};
  if (resource === 'attendance-report') return attendanceReport(state, new URLSearchParams(query));

  const students = Object.values(state.students);
  const studentName = ({ id, fullName: name }: MockStudent) => ({ id, name });
  if (resource === 'student-names') return students.map(studentName);

  const enrollments = Object.values(state.enrollments).map((enrollment): EnrollmentDirectoryRow => {
    const { studentId, classId, status } = enrollment;
    const cls = state.classes[classId];
    const student = state.students[studentId];
    const pause = enrollment.pauses?.[enrollment.pauses.length - 1];
    return {
      id: enrollment.id,
      studentId,
      studentName: student?.fullName ?? 'Student',
      classId,
      className: cls ? className(cls) : 'Class',
      classCode: null,
      dayOfWeek: cls?.dayOfWeek ?? '',
      status,
      statusGroup: enrollmentStatusGroup(status),
      firstDay: enrollment.firstDayOfClass,
      lastDay: enrollment.lastDayOfClass,
      rank: student?.rank,
      pauseStart: pause?.start ?? null,
      pauseEnd: pause?.end ?? null,
      countsTowardSpots: countsTowardSpots(status),
      membershipLinked: !!enrollment.membershipId,
      switchedFrom: enrollment.switchedFromEnrollmentId ? [enrollment.switchedFromEnrollmentId] : [],
      switchedTo: [],
      rate: { present: enrollment.presents60, possible: Math.max(8, enrollment.presents60) },
    };
  });
  if (resource === 'enrollments' || resource === 'pause-returns') {
    if (resource === 'pause-returns') return enrollments.filter((row) => row.pauseEnd);
    return new URLSearchParams(query).get('scope') === 'all'
      ? enrollments : enrollments.filter((row) => row.statusGroup !== 'Ended / other');
  }
  if (resource === 'classes' || resource === 'enrollments-by-day') {
    const classes = Object.values(state.classes).map((cls): AdminClass => {
      const rows = enrollments.filter((row) => row.classId === cls.id && row.statusGroup !== 'Ended / other');
      const capacity = 16;
      const filled = rows.filter((row) => row.countsTowardSpots).length;
      return {
        id: cls.id, name: className(cls), code: null, status: 'Active: Current', dayOfWeek: cls.dayOfWeek,
        ageGroup: cls.ageGroup, capacity, filled, available: capacity - filled,
        enrollments: rows.map((row) => ({
          ...row, rate: { ...row.rate, attended: row.rate.present, percent: Math.round(100 * row.rate.present / row.rate.possible) },
        })),
      };
    });
    if (resource === 'classes') return classes;
    return classes.map((cls): AdminDayRoster => ({
      ...cls,
      enrollments: cls.enrollments.map((row) => ({ ...row, rank: state.students[row.studentId]?.rank ?? null, photo: null })),
    }));
  }

  const studentEnrollments = (id: string) => enrollments.filter((row) => row.studentId === id);
  const membershipsFor = (id: string): AdminMembership[] => Object.values(state.memberships)
    .filter((membership) => membership.memberStudentIds.includes(id))
    .map((membership) => ({
      id: membership.id, name: membership.planName, status: membership.status,
      monthlyRate: membership.priceCents === null ? null : membership.priceCents / 100, billingSystem: 'Demo',
      enrollments: studentEnrollments(id).filter((row) => state.enrollments[row.id]?.membershipId === membership.id),
    }));
  if (resource === 'billing') {
    return { students: students.map((student) => ({
      ...studentName(student), enrolled: student.enrolledYes, memberships: membershipsFor(student.id),
    })) } satisfies AdminBilling;
  }
  if (resource === 'students') {
    return students.map((student): StudentDirectoryRow => {
      const rows = studentEnrollments(student.id);
      return {
        ...studentName(student), lastName: student.lastName, age: student.age ? Number(student.age) : null,
        birthMonth: null, dobMissing: true, enrolled: student.enrolledYes, types: student.knownRole ? [student.knownRole] : [],
        rank: student.rank ?? '', enrollmentCount: rows.length, enrollments: rows, guardians: student.guardians.map(({ relationship }) => relationship),
        startedOn: student.startedOn,
      };
    });
  }
  if (resource.startsWith('students/')) {
    const student = state.students[decodeURIComponent(resource.slice('students/'.length))];
    if (!student) return undefined;
    return {
      ...studentName(student), first: student.firstName, last: student.lastName,
      age: student.age ? Number(student.age) : null, rank: student.rank ?? '', status: student.enrolledYes ? 'Enrolled' : '',
      enrollments: studentEnrollments(student.id), memberships: membershipsFor(student.id), sessions: [],
    } satisfies AdminStudent;
  }

  return undefined;
}

function attendanceReport(state: MockState, query: URLSearchParams) {
  const from = query.get('from') ?? '';
  const to = query.get('to') ?? '';
  if (!validReportRange(from, to, todayInStudioTz())) return undefined;

  for (let day = from; day <= to; day = addDays(day, 1)) ensureDate(state, day);
  const rows = new Map<string, AttendanceReportRow>();
  for (const attendance of Object.values(state.attendance)) {
    const { date, studentId, classId } = attendance;
    const student = studentId ? state.students[studentId] : undefined;
    const cls = state.classes[classId];
    if (!student || !cls || student.knownRole || date < from || date > to) continue;
    const key = `${student.id}:${classId}`;
    const row = rows.get(key) ?? {
      studentId: student.id, studentName: student.fullName, classId, className: className(cls),
      present: 0, absent: 0, unmarked: 0, sessions: [],
    };
    const mark = attendance.present ? 'present' : attendance.absent ? 'absent' : 'unmarked';
    row[mark]++;
    row.sessions.push({ date, mark });
    rows.set(key, row);
  }
  return { from, to, rows: [...rows.values()].map((row) => ({
    ...row, sessions: row.sessions.sort((a, b) => a.date.localeCompare(b.date)),
  })) };
}
