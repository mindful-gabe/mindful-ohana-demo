// Roster roles. The role comes from the
// person's ENROLLMENT for that class only: Enrollments.status first
// (Assistant, Junior Assistant, Parent Enrollment, …), then
// default_attendance_detail (legacy "Assisting", "Coach"). Never from a
// "Coach " name prefix and never from a per-person override. The one gym
// setting is who the Head Coach is; an enrollment that says "Head Coach" also
// works. With no enrollment (someone added on the fly), today's
// attendance_detail decides.
import { gymConfig } from '../config/gymConfig';
import { displayPersonName } from './names';
import { BADGES, type BadgeStyle } from './attendanceDetail';

export type RosterRole = 'head_coach' | 'coach' | 'assistant' | 'junior_assistant' | 'student';

/** Head Coach, Coach, Assistants, Junior Assistants, then students. */
export const ROLE_ORDER: RosterRole[] = ['head_coach', 'coach', 'assistant', 'junior_assistant', 'student'];

export const ROLE_BADGES: Record<Exclude<RosterRole, 'student'>, BadgeStyle> = {
  head_coach: { label: 'HEAD COACH', fg: '#FFFFFF', bg: '#16324A' },
  coach: BADGES.COACH,
  assistant: BADGES.ASSISTANT,
  junior_assistant: BADGES.JRASSISTANT,
};

export interface RoleSettings {
  /** Students record ids shown as Head Coach (gym setting; enrollment "Head Coach" is the fallback). */
  headCoachStudentIds: string[];
}

export interface RoleInputs {
  studentId: string | null;
  attendanceDetail: string | null;
  enrollmentStatus?: string | null;
  enrollmentDefaultDetail?: string | null;
}

/** Map an option/status label to a staff role (legacy "Assisting" = assistant). */
export function roleFromLabel(label: string | null | undefined): RosterRole | null {
  if (!label) return null;
  const l = label.toLowerCase();
  if (/head\s*coach/.test(l)) return 'head_coach';
  if (/^coach$|coaching staff|^coach\b/.test(l)) return 'coach';
  if (/junior\s*assist|\bjr\.?\s*assist/.test(l)) return 'junior_assistant';
  if (/assist/.test(l)) return 'assistant';
  return null;
}

/**
 * Enrollments.status → role (v1.3; option IDs in config since v1.4): Assistant, Junior
 * Assistant, Parent Enrollment (a regular student, no badge, counted), plus any coaching status. Ordinary
 * statuses (Enrolled!, Cancelling Soon, …) say nothing about the role → null.
 */
export function roleFromStatus(status: string | null | undefined): RosterRole | null {
  if (!status) return null;
  // The gym config lists the role statuses with their real Airtable option IDs (v1.4), so
  // the status can arrive as the option name ("Junior Assistant") or its ID ("selvXCi…").
  const s = status.trim();
  const known = gymConfig.roster.enrollmentStatusRoles.find((r) => r.optionId === s || r.status.toLowerCase() === s.toLowerCase());
  if (known) return known.role;
  if (/^parent\s+enrollment$/i.test(s)) return 'student';
  return roleFromLabel(status);
}

export function resolveRole(inp: RoleInputs, settings: RoleSettings): RosterRole {
  const hasEnrollment = inp.enrollmentDefaultDetail != null || inp.enrollmentStatus != null;
  const fromEnrollment = roleFromStatus(inp.enrollmentStatus) ?? roleFromLabel(inp.enrollmentDefaultDetail);
  const isHead = !!inp.studentId && settings.headCoachStudentIds.includes(inp.studentId);
  if (hasEnrollment) {
    // The Head Coach setting only upgrades a coaching enrollment; it never turns a student into staff.
    if (isHead && fromEnrollment && fromEnrollment !== 'student') return 'head_coach';
    return fromEnrollment ?? 'student';
  }
  // No enrollment for this class (added on the fly): today's attendance_detail decides.
  const fromRow = roleFromLabel(inp.attendanceDetail);
  if (isHead && (fromRow === 'coach' || fromRow === 'head_coach')) return 'head_coach';
  return fromRow ?? 'student';
}

export function isStaffRole(role: RosterRole): boolean {
  return role !== 'student';
}

/** "Coach Gabe" → "Gabe" when the badge already carries the title. */
export function displayName(name: string, role: RosterRole): string {
  if (role === 'head_coach' || role === 'coach') return name.replace(/^\s*coach\s+/i, '').trim();
  // v1.14.54 (CALAHR round 5, item 4): "OWEN FIELD-CLOVER" -> "Owen Field-Clover" on every roster card.
  return displayPersonName(name);
}
