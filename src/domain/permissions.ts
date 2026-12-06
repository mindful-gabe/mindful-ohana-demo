// Role-based permissions, as data. The iPad unlocks as a "device" with the
// studio passcode; a 4-digit Coach PIN or Admin PIN elevates it for a few
// minutes. "parent" is reserved for the future Parent Portal,
// which will sign in per family instead of using a shared PIN.

export type AuthRole = 'device' | 'coach' | 'admin' | 'parent';

export type Permission =
  | 'takeTodayAttendance'
  | 'viewRoster'
  | 'editPastAttendance'
  | 'viewRosterChanges'
  | 'approveContactShare'
  | 'suggestEnrollment'
  | 'reviewEnrollmentSuggestions'
  | 'manageSettings'
  | 'viewOwnFamily';

const COACH: Permission[] = [
  'viewRoster',
  'takeTodayAttendance',
  'suggestEnrollment',
  'editPastAttendance',
  'viewRosterChanges',
  'approveContactShare',
];

export const ROLE_PERMISSIONS: Record<AuthRole, Permission[]> = {
  device: ['viewRoster', 'takeTodayAttendance', 'suggestEnrollment'],
  coach: COACH,
  admin: [...COACH, 'reviewEnrollmentSuggestions', 'manageSettings'],
  parent: ['viewOwnFamily'],
};

export function can(role: AuthRole | null | undefined, p: Permission): boolean {
  return !!role && ROLE_PERMISSIONS[role].includes(p);
}

/** The PIN to ask for when the device itself can't do something. */
export function pinRoleFor(p: Permission): 'coach' | 'admin' | null {
  if (can('device', p)) return null;
  if (can('coach', p)) return 'coach';
  if (can('admin', p)) return 'admin';
  return null;
}
