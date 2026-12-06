import './admin-overview.css';
import type { DirectOfficeDestination } from './adminHomeModel';

export type AdminDestination = 'birthdays' | 'trials-waitlist' | 'feature-flags' | 'attendance-trends' | 'classes' | 'attendance' | 'overview' | 'billing' | 'guardians' | 'settings' | 'students' | 'enrollments' | 'enrollments-by-day' | 'store-catalog' | 'data-health' | 'pause-returns' | 'rate-card' | 'billing-gaps' | 'contacts' | 'families' | 'office' | 'prospects-do-today' | 'members-do-today' | 'office-inbox' | 'work-items' | 'office-inbox-two-pane' | 'group-texts' | 'open-items' | 'upcoming' | DirectOfficeDestination;

export const adminDestinations: { key: AdminDestination; label: string; detail: string }[] = [
  // v1.14.36 (Gabe item 8, MIMA_ADMIN_OFFICE): the in-app Office moved here; hidden unless the flag is on
  { key: 'office', label: 'Admin settings', detail: 'PINs, coach PINs, messages setup, pay & hours and the daily Admin lists' },
  { key: 'trials-waitlist', label: 'Trials & waitlist', detail: 'Trials, waitlisted students and class spots to offer' },
  { key: 'birthdays', label: 'Birthdays', detail: 'Current students celebrating today and in the next 30 days' },
  { key: 'attendance-trends', label: 'Attendance trends', detail: 'Four-week rate changes and students missing regular sessions' },
  { key: 'enrollments-by-day', label: 'Enrollments by day', detail: 'Day and class rosters with enrollment statuses' },
  { key: 'enrollments', label: 'All enrollments', detail: 'Student, class, status and enrollment dates' },
  { key: 'pause-returns', label: 'Pause returns', detail: 'Upcoming returns and pause end dates that need review' },
  { key: 'classes', label: 'Classes', detail: 'Class capacity, rosters and Square availability' },
  { key: 'store-catalog', label: 'Square store catalog', detail: 'In-app products, prices and inventory' },
  { key: 'attendance', label: 'Attendance report', detail: 'Student and class attendance for a date range' },
  { key: 'contacts', label: 'Contacts directory', detail: 'Browse student and staff contacts by day and class' },
  { key: 'guardians', label: 'Guardian directory', detail: 'Find contact information by student or guardian name' },
  { key: 'data-health', label: 'Data Health', detail: 'Airtable issues and Square spot mismatches' },
  { key: 'settings', label: 'Settings & feature flags', detail: 'Compare TEST and LIVE feature settings' },
  { key: 'feature-flags', label: 'Feature flags', detail: 'Which features are on in TEST and LIVE, and why' },
  { key: 'rate-card', label: 'Rate Card', detail: 'Monthly class rates and sibling discount' },
  { key: 'billing-gaps', label: 'Billing gaps report', detail: 'Unlinked active enrollments and memberships without active coverage' },
  { key: 'overview', label: 'Billing overview', detail: 'Active memberships, monthly rates and coverage gaps' },
  { key: 'students', label: 'Students', detail: 'Age, guardians and current enrollments' },
  { key: 'billing', label: 'Billing by student', detail: 'Memberships and covered enrollments for each student' },
];

export function AdminMenu({ onSelect, trendsEnabled = false, contactsEnabled = false, familiesEnabled = false, flagsViewEnabled = false, waitlistEnabled = false, birthdaysEnabled = false, officeEnabled = false, groupTextsEnabled = false, rollingAttendanceEnabled = false, twoPaneEnabled = false, developerPagesVisible = true }: { onSelect: (destination: AdminDestination) => void; trendsEnabled?: boolean; contactsEnabled?: boolean; familiesEnabled?: boolean; flagsViewEnabled?: boolean; waitlistEnabled?: boolean; birthdaysEnabled?: boolean; officeEnabled?: boolean; groupTextsEnabled?: boolean; rollingAttendanceEnabled?: boolean; twoPaneEnabled?: boolean; developerPagesVisible?: boolean }) {
  const items = [
    ...adminDestinations.filter(({ key }) => (developerPagesVisible || !['data-health', 'settings', 'feature-flags'].includes(key)) && (key !== 'attendance-trends' || trendsEnabled) && (key !== 'contacts' || contactsEnabled) && (key !== 'feature-flags' || flagsViewEnabled) && (key !== 'trials-waitlist' || waitlistEnabled) && (key !== 'birthdays' || birthdaysEnabled) && (key !== 'office' || officeEnabled)),
    ...(twoPaneEnabled ? [
      { key: 'work-items' as AdminDestination, label: 'Work Items (two-pane)', detail: 'Left list + always-open Action Plan, Convo With AI, and Comms pane' },
      { key: 'office-inbox-two-pane' as AdminDestination, label: 'Admin Inbox (two-pane)', detail: 'Messages threads paired with the linked Work Item Action Plan' },
    ] : []),
    ...(familiesEnabled ? [{ key: 'families' as AdminDestination, label: 'Families', detail: 'Households with sibling cards, guardians, memberships and contact issues' }] : []),
    ...(rollingAttendanceEnabled ? [{ key: 'upcoming' as AdminDestination, label: 'Rolling 3-week attendance', detail: 'Preview next 3 class weeks, per-class spots, protected rows and Sunday cleanup dry run' }] : []),
    ...(groupTextsEnabled ? [{ key: 'group-texts' as AdminDestination, label: 'Group texts (preview)', detail: 'Build a recipient list and preview a group text (read only)' }] : []),
  ];
  return (
    <section aria-labelledby="admin-menu-heading">
      <h2 id="admin-menu-heading">Admin menu</h2>
      <div class="mima-admin-destinations">
        {items.map(({ key, label, detail }) => (
          <button key={key} type="button" onClick={() => onSelect(key)}>
            <strong>{label}</strong>
            <small>{detail}</small>
          </button>
        ))}
      </div>
    </section>
  );
}
