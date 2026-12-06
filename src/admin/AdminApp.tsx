import { AdminStudentFilter } from './AdminStudentFilter';
import { createPortal } from 'preact/compat';
import type { AdminAppProps } from '../ui/AdminAppHook';
import { reviewerSession } from '../state/review';
import { openItems } from '../state/openItems';
import { notificationsOpen } from '../state/notifications';
import { deviceSession, elevation } from '../state/store';
import { AdminGate } from './AdminGate';
import { DataHealth } from './DataHealth';
import { AdminMenu, adminDestinations, type AdminDestination } from './AdminMenu';
import { EnrollmentsByDay } from './EnrollmentsByDay';
import { StoreCatalog } from './StoreCatalog';
import { EnrollmentDirectory } from './EnrollmentDirectory';
import { RateCard } from './RateCard';
import { PauseReturns } from './PauseReturns';
import { PauseStudentSheet } from './PauseStudentSheet';
import { usePauseStudentStatus } from './usePauseStudent';
import { AttendanceTrends } from './AttendanceTrends';
import { useAttendanceTrendsEnabled } from './useAttendanceTrends';
import { TrialsWaitlist } from './TrialsWaitlist';
import { useTrialsWaitlistEnabled } from './useTrialsWaitlist';
import { Birthdays } from './Birthdays';
import { useBirthdaysEnabled } from './useBirthdays';
import { RollingAttendance } from './RollingAttendance';
import { useRollingAttendanceEnabled } from './useRollingAttendance';
import { GroupTexts } from './GroupTexts';
import { useGroupTextsEnabled } from './useGroupTexts';
import { AdminHome } from './AdminHome';
import { AdminHomeUnified } from './AdminHomeUnified';
import { AdminOfficeScreen } from './AdminOfficeScreen';
import { buildAdminHomeDestinations, DIRECT_OFFICE_META, isDirectOfficeDestination } from './adminHomeModel';
import { useAdminHomeEnabled } from './useAdminHome';
import { useAdminPersonLineEnabled } from './useAdminPersonLine';
import { useAdminDeclutterEnabled } from './useAdminDeclutter';
import { AdminSidebar } from './AdminSidebar';
import { createPlaceholderBadgeProvider } from './adminSidebarBadges';
import { buildAdminSidebarTree, DEVELOPER_PAGES } from './adminSidebarModel';
import { useAdminSidebarEnabled } from './useAdminSidebar';
import { DoTodayScreen } from './DoTodayScreen';
import { useDoTodayEnabled } from './useDoToday';
import { countDoTodayDue } from '../domain/doToday';
import { FeatureFlagsView } from './FeatureFlagsView';
import { useFeatureFlagsViewEnabled } from './useFeatureFlagsView';
import { AttendanceReportScreen } from './AttendanceReportScreen';
import { BillingGapsReport } from './BillingGapsReport';
import { BillingOverview } from './BillingOverview';
import { isActiveBillingStudent } from './billingSummary';
import { StudentDirectory } from './StudentDirectory';
import { FeatureSettings } from './FeatureSettings';
import { GuardianDirectory } from './GuardianDirectory';
import { ContactsDirectory } from './ContactsDirectory';
import { useContactsDirectoryEnabled } from './useContactsDirectory';
import { FamiliesDirectory } from './FamiliesDirectory';
import { useFamiliesDirectoryEnabled } from './useFamiliesDirectory';
import { ClassBoard } from './ClassBoard';
import {
  EnrollmentActionFeedbackBanner,
  EnrollmentActionSheet,
  type EnrollmentActionIntent,
  type EnrollmentActionOutcome,
  type EnrollmentActionsContext,
} from './EnrollmentActions';
import { useEnrollmentActionsEnabled } from './useEnrollmentActions';
import { clearAdminResourceCache, prefetchAdminResource, useAdminResource } from './useAdminResource';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { requestAdmin, type AdminSession } from './api';
import { OfficeInbox, OfficeInboxBadge, useOfficeInboxEnabled, useOfficeInboxBadge } from './OfficeInbox';
import { TwoPaneWorkspace } from './TwoPaneWorkspace';
import type { InboxStudent } from '../api/officeInbox';
import { StudentAttendanceHistory, StudentEnrollmentHistory } from './StudentAttendanceHistory';
import { StudentProfileSummary } from './StudentProfileSummary';
import { AdminSearch } from './AdminSearch';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { formatAdminDate } from './adminDates';
import type { AdminBilling, AdminClass, AdminEnrollment, AdminMembership, AdminStudent, AdminStudentName, SquareCheck } from './types';
import './admin.css';
import { onBack } from '../platform/backNav';
import { coachModeLabel, signedInCoachFirst } from '../state/coachName';
import { OfficeInAdmin } from './OfficeInAdmin';
import { adminAllowed, signedInCoachKey } from '../state/adminAccess';
import { isPlaceholderStudentName, officeData, officeMarks, officeStatus } from '../state/office';

const adminSections = [
  ['menu', 'Admin menu'], ['classes', 'Classes'], ['attendance', 'Attendance report'],
  ['overview', 'Billing overview'], ['billing', 'Billing'],
] as const;

type Screen = 'menu' | AdminDestination;
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** v1.14.43: how long after Office opens the billing read starts in the background. */
export const BILLING_PREFETCH_MS = 4_000;

/** v1.14.113: the Admin Inbox entry opens Messages filtered to the Admin Inbox (MIMA_INBOX_IN_MESSAGES). */
export const inboxInMessagesOn = () => officeStatus.value?.inboxInMessages === true;
export function openInboxInMessages(close: () => void) {
  close();
  void import('../ui/Messages').then((m) => m.openMessages({ filter: 'admin-inbox' }));
}

export default function AdminApp({ coachToken, adminToken, onClose, initialScreen }: AdminAppProps) {
  const token = coachToken ?? adminToken;
  const device = deviceSession.value;
  const coach = elevation.value;
  const reviewer = reviewerSession.value;
  const active = !!token && !!device && coach?.token === token;
  const exit = useRef(onClose);
  exit.current = onClose;
  useEffect(() => { if (!active) exit.current(); }, [active]);
  // v1.14.38 (review): while Admin is open, toasts, Messages and PIN sheets opened from inside it show ABOVE Admin (admin.css)
  useEffect(() => {
    document.body.classList.add('mima-admin-open');
    return () => document.body.classList.remove('mima-admin-open');
  }, []);
  if (!active) return null;
  return createPortal(
    <AdminGate coachToken={token} reviewer={reviewer} expiresAt={Math.min(device.expiresAt, coach.expiresAt)} onClose={onClose}>
      {(session) => <AdminBoard session={session} onClose={onClose} initialScreen={initialScreen} />}
    </AdminGate>,
    document.body,
  );
}

function AdminBoard({ session, onClose, initialScreen }: { session: AdminSession; onClose: () => void; initialScreen?: string }) {
  // v1.14.36 (item 8): Office inside Admin, when the site has MIMA_ADMIN_OFFICE on (the coach menu's Office tile opens it directly)
  const officeEnabled = officeStatus.value?.adminOffice === true;
  // Dec 4, 2026 (MIMA_ADMIN_TWO_PANE): two-pane Work Items & Office Inbox on TEST (off on LIVE).
  const twoPaneEnabled = officeStatus.value?.adminTwoPane === true;
  const trends = useAttendanceTrendsEnabled(session, onClose);
  const declutter = useAdminDeclutterEnabled(session, onClose);
  const sidebarStatus = useAdminSidebarEnabled(session, onClose);
  const doToday = useDoTodayEnabled(session, onClose);
  const flagsView = useFeatureFlagsViewEnabled(session, onClose);
  const waitlist = useTrialsWaitlistEnabled(session, onClose);
  const birthdays = useBirthdaysEnabled(session, onClose);
  const rollingAttendance = useRollingAttendanceEnabled(session, onClose);
  const rollingAttendanceEnabled = rollingAttendance.data?.enabled === true;
  const groupTexts = useGroupTextsEnabled(session, onClose);
  const groupTextsEnabled = groupTexts.data?.enabled === true;
  const app = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const mainPane = useRef<HTMLElement>(null);
  const listScroll = useRef(0);
  const restoreListScroll = useRef(false);
  // v1.14.113: 'office-inbox' = the standalone Inbox screen (Messages' "Open the Inbox screen" opens Admin there)
  const [screen, setScreen] = useState<Screen>(initialScreen === 'office' && officeEnabled ? 'office' : initialScreen === 'office-inbox' ? 'office-inbox' : initialScreen === 'work-items' && twoPaneEnabled ? 'work-items' : initialScreen === 'office-inbox-two-pane' && twoPaneEnabled ? 'office-inbox-two-pane' : 'classes');
  const [adminHomeChecked, setAdminHomeChecked] = useState(false);
  useEffect(() => {
    if (screen === 'menu' && !adminHomeChecked) setAdminHomeChecked(true);
  }, [screen, adminHomeChecked]);
  const adminHome = useAdminHomeEnabled(adminHomeChecked ? session : null, onClose);
  const adminHomeEnabled = adminHome.data?.enabled === true;
  const [personLineChecked, setPersonLineChecked] = useState(false);
  useEffect(() => {
    if ((screen === 'students' || screen === 'enrollments' || screen === 'trials-waitlist' || screen === 'pause-returns') && !personLineChecked) {
      setPersonLineChecked(true);
    }
  }, [screen, personLineChecked]);
  const adminPersonLine = useAdminPersonLineEnabled(personLineChecked ? session : null, onClose);
  const personLineEnabled = adminPersonLine.data?.enabled === true;
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [enrollmentClass, setEnrollmentClass] = useState<Pick<AdminClass, 'id' | 'name'>>();
  const [studentTrail, setStudentTrail] = useState<(AdminStudentName & { enrollmentId?: string })[]>([]);
  const student = studentTrail[studentTrail.length - 1];
  const [refresh, setRefresh] = useState(0);
  const [classDestination, setClassDestination] = useState<{ id: string; revision: number }>();
  const [expandedClass, setExpandedClass] = useState<string | null>();
  const [billingOpened, setBillingOpened] = useState(false);
  // v1.14.43 (CALAHR 23 Nov I): billing (about 10 s to read from Airtable) starts loading in the background a few seconds after Office
  // opens, so Billing by student / Billing overview open without the long skeleton. One read, shared by both screens.
  useEffect(() => {
    const t = window.setTimeout(() => setBillingOpened(true), BILLING_PREFETCH_MS);
    // v1.14.47 (CALAHR round 2, item 2): the Billing gaps report is read in the background too, after billing.
    const g = window.setTimeout(() => void prefetchAdminResource('billing-gaps', session), BILLING_PREFETCH_MS + 4_000);
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(g);
    };
  }, []);
  const contactsEnabled = useContactsDirectoryEnabled(session, onClose);
  const familiesStatus = useFamiliesDirectoryEnabled(session, onClose);
  const familiesEnabled = familiesStatus.data?.enabled === true;
  const enrollActionsStatus = useEnrollmentActionsEnabled(session, onClose);
  const enrollActionsEnabled = enrollActionsStatus.data?.enabled === true;
  const [actionIntent, setActionIntent] = useState<EnrollmentActionIntent | null>(null);
  const [actionOutcome, setActionOutcome] = useState<EnrollmentActionOutcome | null>(null);
  const [mutationVersion, setMutationVersion] = useState(0);
  const enrollmentActions = useMemo<EnrollmentActionsContext | undefined>(
    () => (enrollActionsEnabled ? {
      enabled: true,
      onOpen: (intent) => {
        setActionOutcome(null);
        setActionIntent(intent);
      },
    } : undefined),
    [enrollActionsEnabled],
  );
  const actionStudentNames = useAdminResource<AdminStudentName[]>(
    actionIntent && (actionIntent.kind === 'add-enrolled' || actionIntent.kind === 'add-waitlist') ? 'student-names' : null,
    session,
    refresh,
    onClose,
    true,
  );
  const handleEnrollmentMutated = (outcome: EnrollmentActionOutcome) => {
    setActionIntent(null);
    setActionOutcome(outcome);
    clearAdminResourceCache();
    setRefresh((value) => value + 1);
    setMutationVersion((value) => value + 1);
  };
  const handleEnrollmentUndone = () => {
    setActionOutcome({ message: 'Previous enrollment change undone.' });
    clearAdminResourceCache();
    setRefresh((value) => value + 1);
    setMutationVersion((value) => value + 1);
  };
  const sidebarEnabled = sidebarStatus.data?.enabled === true;
  const sidebarNested = sidebarStatus.data?.nestedEnabled === true;
  const doTodayEnabled = doToday.data?.enabled === true;
  const canViewAdminDoToday = typeof sidebarStatus.data?.canViewAdminDoToday === 'boolean'
    ? sidebarStatus.data.canViewAdminDoToday
    : adminAllowed(signedInCoachKey(), officeStatus.value?.adminPeople);
  const loadedOffice = officeData.value;
  const loadedMarks = officeMarks.value;
  const doTodayCounts = useMemo(
    () => (doTodayEnabled && loadedOffice ? countDoTodayDue(loadedOffice, loadedMarks) : { prospects: 0, members: 0 }),
    [doTodayEnabled, loadedOffice, loadedMarks],
  );
  // Office Inbox v1 (flag MIMA_OFFICE_INBOX, off by default).
  const inbox = useOfficeInboxEnabled(session, onClose);
  const inboxEnabled = inbox.status?.enabled === true;
  const { badge: inboxBadge } = useOfficeInboxBadge(inboxEnabled ? inbox.client : null);
  const inboxNames = useAdminResource<AdminStudentName[]>(inboxEnabled ? 'student-names' : null, session, 0, onClose);
  // Link picker: the chosen student's enrollments come from the existing read-only student profile (one request).
  const loadInboxStudentLinks = async (studentId: string): Promise<Pick<InboxStudent, 'enrollments' | 'recentEntries'>> => {
    const profile = await requestAdmin<AdminStudent>(`students/${encodeURIComponent(studentId)}`, session);
    return { enrollments: profile.enrollments.map((e) => ({ id: e.id, label: `${e.className} (${e.status})` })), recentEntries: [] };
  };
  // v1.14.52 (CALAHR round 4, item 4): Data Health and the feature-flag pages are developer pages, only for Gabe.
  const devPages = signedInCoachKey() === 'gabe';
  // v1.14.102 (CALAHR item 14): the same open-items count as the bell (null until every source has loaded, like the bell)
  const openNow = openItems.value;
  const openItemsNow = useMemo(() => (openNow.ready ? { count: openNow.total } : null), [openNow.ready, openNow.total]);
  const sidebarNodes = useMemo(
    () => buildAdminSidebarTree({
      canViewAdminDoToday,
      developerPagesVisible: devPages,
      trendsEnabled: trends.data?.enabled === true,
      contactsEnabled: contactsEnabled.data?.enabled === true,
      flagsViewEnabled: flagsView.data?.enabled === true,
      waitlistEnabled: waitlist.data?.enabled === true,
      birthdaysEnabled: birthdays.data?.enabled === true,
      officeEnabled,
      doTodayEnabled,
      groupTextsEnabled,
      officeInboxEnabled: inboxEnabled,
      twoPaneEnabled,
      nestedEnabled: sidebarNested,
      openItems: openItemsNow, // v1.14.102 (item 14): the bell's number
      badgeProvider: createPlaceholderBadgeProvider({
        ...(inboxEnabled ? { inbox: inboxBadge.total } : {}),
        'prospects-do-today': doTodayCounts.prospects,
        'members-do-today': doTodayCounts.members,
      }),
      ...(rollingAttendanceEnabled || familiesEnabled ? {
        destinations: [
          ...adminDestinations,
          ...(familiesEnabled ? [{ key: 'families', label: 'Families', detail: 'Households with sibling cards, guardians, memberships and contact issues' }] : []),
          ...(rollingAttendanceEnabled ? [{ key: 'upcoming', label: 'Rolling 3-week attendance', detail: 'Preview next 3 class weeks, per-class spots, protected rows and Sunday cleanup dry run' }] : []),
        ],
      } : {}),
    }),
    [
      canViewAdminDoToday,
      devPages,
      trends.data?.enabled,
      contactsEnabled.data?.enabled,
      familiesEnabled,
      flagsView.data?.enabled,
      waitlist.data?.enabled,
      birthdays.data?.enabled,
      rollingAttendanceEnabled,
      officeEnabled,
      doTodayEnabled,
      groupTextsEnabled,
      inboxEnabled,
      twoPaneEnabled,
      sidebarNested,
      openItemsNow,
      inboxBadge.total,
      doTodayCounts.prospects,
      doTodayCounts.members,
    ],
  );
  const classes = useAdminResource<Omit<AdminClass, 'enrollments' | 'heldNotCounted'>[]>('classes?view=summary', session, refresh, onClose, true);
  const rosters = useAdminResource<AdminClass[]>(
    classes.data && screen === 'classes' && !student && expandedClass !== null ? 'classes?view=rosters' : null,
    session, refresh, onClose, true,
  );
  const square = useAdminResource<Record<string, SquareCheck>>('square', session, refresh, onClose, true);
  const rostersByClass = new Map(rosters.data?.map((entry) => [entry.id, entry]));
  const classCards = classes.data?.map((summary) => {
    const roster = rostersByClass.get(summary.id);
    const entry = roster ?? summary;
    return {
      ...entry,
      enrollments: roster?.enrollments,
      square: entry.code ? square.data?.[entry.code] ?? (square.failed ? { status: 'unavailable' } : square.data ? null : undefined) : null,
    };
  });
  const retryClasses = () => setRefresh((value) => value + 1);
  const billing = useAdminResource<AdminBilling>(billingOpened ? 'billing' : null, session, refresh, onClose);
  const getScroller = () => (sidebarEnabled ? mainPane.current : app.current?.closest('.mima-admin-overlay') ?? null);
  useLayoutEffect(() => {
    const scroller = getScroller();
    if (!scroller) return;
    if (restoreListScroll.current) {
      restoreListScroll.current = false;
      scroller.scrollTop = listScroll.current;
    } else if (!(screen === 'classes' && classDestination && !student)) {
      scroller.scrollTop = 0;
    }
  }, [screen, student?.id, classDestination, sidebarEnabled]);

  // v1.14.27 (Gabe item 3): browser Back (Cmd+[, back swipe) steps back inside Admin: the open student, then the screens
  // visited before, then back to Attendance. It never leaves the app or signs anyone out.
  const visited = useRef<Screen[]>([]);
  const backState = useRef({ student: false, screen, onClose });
  backState.current = { student: !!student, screen, onClose };
  useEffect(() => onBack(() => {
    const st = backState.current;
    if (st.student) return void backFromStudentRef.current();
    const previous = visited.current.pop();
    if (previous) return void navigate(previous, undefined, undefined, false);
    st.onClose();
  }), []);
  const backFromStudentRef = useRef(() => {});

  function navigate(next: Screen, selectedClass?: Pick<AdminClass, 'id' | 'name'>, focusClass?: string, remember = true) {
    if (remember && next !== screen) visited.current = [...visited.current, screen].slice(-30);
    setClassDestination((previous) => focusClass ? { id: focusClass, revision: (previous?.revision ?? 0) + 1 } : undefined);
    if (focusClass) setExpandedClass(focusClass);
    setEnrollmentClass(next === 'enrollments' ? selectedClass : undefined);
    setStudentTrail([]);
    setSidebarOpen(false);
    setScreen(next);
    if (next === 'billing' || next === 'overview') setBillingOpened(true);
  }

  const extraSection = adminSections.some(([destination]) => destination === screen)
    ? undefined
    : screen === 'group-texts'
      ? { key: 'group-texts' as const, label: 'Group texts (preview)' }
      : screen === 'work-items'
        ? { key: 'work-items' as const, label: 'Work Items' }
      : screen === 'office-inbox-two-pane'
        ? { key: 'office-inbox-two-pane' as const, label: 'Admin Inbox' }
      : screen === 'upcoming'
        ? { key: 'upcoming' as const, label: 'Rolling 3-week attendance' }
      : screen === 'families'
        ? { key: 'families' as const, label: 'Families' }
      : isDirectOfficeDestination(screen)
        ? { key: screen, label: DIRECT_OFFICE_META[screen].label }
        : adminDestinations.find(({ key }) => key === screen);
  const sections = extraSection
    ? [adminSections[0], [extraSection.key, extraSection.label] as const, ...adminSections.slice(1)]
    : adminSections;
  useEffect(() => {
    const row = nav.current;
    const current = row?.querySelector('[aria-current]');
    if (!row || !current) return;
    const viewport = row.getBoundingClientRect();
    const tab = current.getBoundingClientRect();
    if (tab.left < viewport.left) row.scrollLeft += tab.left - viewport.left;
    else if (tab.right > viewport.right) row.scrollLeft += tab.right - viewport.right;
  }, [screen, student?.id]);
  function rememberListScroll() {
    if (!student) listScroll.current = getScroller()?.scrollTop ?? 0;
  }
  const showStudent = (entry: AdminStudentName & { enrollmentId?: string }) => {
    rememberListScroll();
    setStudentTrail([entry]);
  };
  const jumpToStudent = (entry: AdminStudentName) => {
    rememberListScroll();
    setStudentTrail((trail) => trail[trail.length - 1]?.id === entry.id ? trail : [...trail, entry]);
  };
  const backFromStudent = () => {
    restoreListScroll.current = studentTrail.length === 1;
    setStudentTrail((trail) => trail.slice(0, -1));
  };
  backFromStudentRef.current = backFromStudent;

  const mainContent = (
    <>
      {actionOutcome && (
        <EnrollmentActionFeedbackBanner
          outcome={actionOutcome}
          session={session}
          onDismiss={() => setActionOutcome(null)}
          onUndone={handleEnrollmentUndone}
        />
      )}
      {student && <StudentDetail key={student.id} student={student} session={session}
        onBack={backFromStudent} onUnauthorized={onClose} enrollmentActions={enrollmentActions} externalRefresh={mutationVersion} />}
      <div hidden={!!student}>
        {screen === 'menu' ? (adminHomeEnabled
          ? <AdminHomeUnified
              session={session}
              onUnauthorized={onClose}
              onSelect={navigate}
              onLeaveToRoster={onClose}
              onStudentSearch={() => app.current?.querySelector<HTMLInputElement>('.mima-admin-search input[type="search"]')?.focus()}
              trialsWaitlistEnabled={waitlist.data?.enabled === true}
              destinations={buildAdminHomeDestinations({
                baseDestinations: adminDestinations,
                developerPagesVisible: devPages,
                canOpenPayAndHours: canViewAdminDoToday,
                trendsEnabled: trends.data?.enabled === true,
                contactsEnabled: contactsEnabled.data?.enabled === true,
                familiesEnabled,
                flagsViewEnabled: flagsView.data?.enabled === true,
                waitlistEnabled: waitlist.data?.enabled === true,
                birthdaysEnabled: birthdays.data?.enabled === true,
                groupTextsEnabled,
                officeInboxEnabled: inboxEnabled,
                twoPaneEnabled,
                doTodayEnabled,
                officeStatus: officeStatus.value,
              })}
            />
          : declutter.data?.enabled
          ? <AdminHome onSelect={navigate} trendsEnabled={trends.data?.enabled === true}
            destinations={[
              ...adminDestinations.filter(({ key }) => (devPages || !DEVELOPER_PAGES.has(key)) && (key !== 'contacts' || contactsEnabled.data?.enabled === true) && (key !== 'feature-flags' || flagsView.data?.enabled === true) && (key !== 'trials-waitlist' || waitlist.data?.enabled === true) && (key !== 'birthdays' || birthdays.data?.enabled === true) && (key !== 'office' || officeEnabled)),
              ...(familiesEnabled ? [{ key: 'families', label: 'Families', detail: 'Households with sibling cards, guardians, memberships and contact issues' }] : []),
              ...(rollingAttendanceEnabled ? [{ key: 'upcoming', label: 'Rolling 3-week attendance', detail: 'Preview next 3 class weeks, per-class spots, protected rows and Sunday cleanup dry run' }] : []),
              ...(groupTextsEnabled ? [{ key: 'group-texts', label: 'Group texts (preview)', detail: 'Build a recipient list and preview a group text (read only)' }] : []),
              ...(twoPaneEnabled ? [
                { key: 'work-items', label: 'Work Items (two-pane)', detail: 'Left list + always-open Action Plan, Convo With AI, and Comms pane' },
                { key: 'office-inbox-two-pane', label: 'Admin Inbox (two-pane)', detail: 'Messages threads paired with the linked Work Item Action Plan' },
              ] : []),
            ]} />
          : <AdminMenu developerPagesVisible={devPages} onSelect={navigate} trendsEnabled={trends.data?.enabled === true} contactsEnabled={contactsEnabled.data?.enabled === true} familiesEnabled={familiesEnabled} flagsViewEnabled={flagsView.data?.enabled === true} waitlistEnabled={waitlist.data?.enabled === true} birthdaysEnabled={birthdays.data?.enabled === true} officeEnabled={officeEnabled} groupTextsEnabled={groupTextsEnabled} rollingAttendanceEnabled={rollingAttendanceEnabled} twoPaneEnabled={twoPaneEnabled} />)
          : isDirectOfficeDestination(screen) ? (adminHomeEnabled
            ? <AdminOfficeScreen screen={screen} session={session} onBack={() => navigate('menu')} onLeave={onClose} />
            : null)
          : screen === 'group-texts' ? (groupTextsEnabled ? <GroupTexts session={session} onUnauthorized={onClose} /> : null)
          : screen === 'upcoming' ? (rollingAttendanceEnabled ? <RollingAttendance session={session} onUnauthorized={onClose} onSelect={showStudent} /> : null)
          : screen === 'enrollments-by-day' ? <EnrollmentsByDay session={session} onUnauthorized={onClose} onSelect={showStudent} />
          : screen === 'prospects-do-today' ? (doTodayEnabled ? <DoTodayScreen audience="prospects" session={session} onSelectStudent={showStudent} /> : null)
          : screen === 'members-do-today' ? (doTodayEnabled ? <DoTodayScreen audience="members" session={session} onSelectStudent={showStudent} /> : null)
          : screen === 'work-items' ? (twoPaneEnabled ? <TwoPaneWorkspace
              mode="work-items"
              coachToken={session.coachToken}
              inboxClient={inboxEnabled ? inbox.client : null}
              onSwitchMode={(nextMode) => navigate(nextMode === 'work-items' ? 'work-items' : 'office-inbox-two-pane')}
            /> : null)
          : screen === 'office-inbox-two-pane' ? (twoPaneEnabled ? <TwoPaneWorkspace
              mode="office-inbox"
              coachToken={session.coachToken}
              inboxClient={inboxEnabled ? inbox.client : null}
              onSwitchMode={(nextMode) => navigate(nextMode === 'work-items' ? 'work-items' : 'office-inbox-two-pane')}
            /> : null)
          : screen === 'office-inbox' ? (inboxEnabled && inbox.status ? <OfficeInbox
              session={session} client={inbox.client} baseId={inbox.status.baseId}
              students={(inboxNames.data || []).filter((s) => !isPlaceholderStudentName(s.name))} loadStudentLinks={loadInboxStudentLinks}
              onUnauthorized={onClose}
              onOpenStudent={(id, options) => showStudent({
                id, name: inboxNames.data?.find((s) => s.id === id)?.name || 'Student',
                enrollmentId: options?.enrollmentId,
              })}
            /> : null)
          : screen === 'office' ? (officeEnabled ? <OfficeInAdmin session={session} onLeave={onClose} /> : null)
          : screen === 'store-catalog' ? <StoreCatalog session={session} onUnauthorized={onClose} />
          : screen === 'enrollments' ? <EnrollmentDirectory session={session} onUnauthorized={onClose} onSelect={showStudent} initialClass={enrollmentClass} enrollmentActions={enrollmentActions} externalRefresh={mutationVersion} personLineEnabled={personLineEnabled} />
          : screen === 'trials-waitlist' ? (waitlist.data?.enabled ? <TrialsWaitlist session={session} onUnauthorized={onClose} onSelect={showStudent}
            onContacts={contactsEnabled.data?.enabled ? () => navigate('contacts') : undefined} enrollmentActions={enrollmentActions} externalRefresh={mutationVersion} personLineEnabled={personLineEnabled} /> : null)
          : screen === 'birthdays' ? (birthdays.data?.enabled ? <Birthdays session={session} onUnauthorized={onClose} onSelect={showStudent} /> : null)
          : screen === 'attendance-trends' ? (trends.data?.enabled ? <AttendanceTrends session={session} onUnauthorized={onClose} onSelect={showStudent} /> : null)
          : screen === 'feature-flags' ? (flagsView.data?.enabled ? <FeatureFlagsView session={session} onUnauthorized={onClose} /> : null)
          : screen === 'pause-returns' ? <PauseReturns session={session} onUnauthorized={onClose} onSelect={showStudent} personLineEnabled={personLineEnabled} />
          : screen === 'billing-gaps' ? <BillingGapsReport session={session} onUnauthorized={onClose} onStudent={showStudent} />
          : screen === 'rate-card' ? <RateCard session={session} onUnauthorized={onClose} />
          : screen === 'students' ? <StudentDirectory session={session} onUnauthorized={onClose} onSelect={showStudent} personLineEnabled={personLineEnabled} />
          : screen === 'contacts' ? (contactsEnabled.data?.enabled ? <ContactsDirectory session={session} onUnauthorized={onClose} onSelect={showStudent}
            onGuardians={() => navigate('guardians')} /> : null)
          : screen === 'families' ? (familiesEnabled ? <FamiliesDirectory session={session} onUnauthorized={onClose} onSelect={showStudent}
            onGuardians={() => navigate('guardians')} onContacts={contactsEnabled.data?.enabled ? () => navigate('contacts') : undefined} /> : null)
          : screen === 'guardians' ? <GuardianDirectory session={session} onUnauthorized={onClose} />
          : screen === 'data-health' ? <DataHealth session={session} onUnauthorized={onClose} onStudent={showStudent}
            onClass={(id) => navigate('classes', undefined, id)} />
          : screen === 'settings' ? <FeatureSettings session={session} onUnauthorized={onClose} />
          : screen === 'attendance' ? <AttendanceReportScreen session={session} onUnauthorized={onClose} />
          : <>
          {(screen !== 'overview' || !billing.data) && <div class="mima-admin-section-heading">
            <h2>{screen === 'classes' ? 'Class availability' : screen === 'overview' ? 'Billing overview' : 'Billing by student'}</h2>
            <button type="button" onClick={retryClasses}>Refresh</button>
          </div>}
          {screen === 'classes' ? <>
            {classes.failed && <AdminReadError label="classes" status={classes.errorStatus} onRetry={() => setRefresh((value) => value + 1)} />}
            {classCards ? <ClassBoard key={classDestination?.revision} classes={classCards} onSelect={showStudent}
              expanded={expandedClass} onExpand={setExpandedClass} onViewEnrollments={(entry) => navigate('enrollments', entry)}
              focusClass={classDestination?.id}
              enrollmentActions={enrollmentActions}
              rosterStatus={rosters.data ? undefined : { failed: rosters.failed, errorStatus: rosters.errorStatus, retry: retryClasses }} /> : !classes.failed && <AdminLoading label="classes" />}
          </> : billing.data
            ? screen === 'overview'
              ? <BillingOverview billing={billing.data} onViewStudents={() => navigate('billing')} onRefresh={retryClasses} session={session} onUnauthorized={onClose} />
              : <BillingBoard billing={billing.data} onSelect={showStudent} />
            : billing.failed ? <AdminReadError label="billing" status={billing.errorStatus} onRetry={() => setRefresh((value) => value + 1)} />
              : <AdminLoading label="billing" />}
        </>}
      </div>
      {actionIntent && enrollActionsEnabled && (
        <EnrollmentActionSheet
          intent={actionIntent}
          classes={classCards ?? classes.data ?? []}
          students={actionStudentNames.data ?? []}
          session={session}
          onClose={() => setActionIntent(null)}
          onSuccess={handleEnrollmentMutated}
        />
      )}
    </>
  );

  const isTwoPaneView = twoPaneEnabled && !student && (screen === 'work-items' || screen === 'office-inbox-two-pane');
  return (
    <div class={sidebarEnabled ? 'mima-admin mima-admin--sidebar' : 'mima-admin'} ref={app}>
      <header class="mima-admin-header">
        <div class="mima-admin-wrap mima-admin-top">
          {sidebarEnabled && (
            <button
              type="button"
              class="mima-admin-sidebar-toggle"
              data-testid="admin-sidebar-toggle"
              aria-label={sidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={sidebarOpen}
              aria-controls="mima-admin-sidebar-nav"
              onClick={() => setSidebarOpen((open) => !open)}
            >
              <span aria-hidden="true">☰</span> Menu
            </button>
          )}
          {/* v1.14.27 (Gabe item 3): a clear way back to the attendance app on every Admin screen */}
          <button type="button" class="mima-admin-close mima-admin-attendance-back" data-testid="admin-back-to-attendance" onClick={onClose}>
            <span aria-hidden="true" class="mima-admin-attendance-back__arrow">‹</span>Back to Attendance
          </button>
          <h1>MiMA Admin</h1>
          {/* v1.14.27 (Gabe item 4): who is signed in, on every Admin screen too */}
          <span class="mima-admin-coach-badge" data-testid="admin-coach-badge">{coachModeLabel(signedInCoachFirst.value)}</span>
          <AdminSearch classes={classes.data} session={session} onUnauthorized={onClose}
            onStudent={jumpToStudent} onClass={(id) => navigate('classes', undefined, id)} />
        </div>
        {!sidebarEnabled && (
          <nav ref={nav} class="mima-admin-wrap mima-admin-nav" aria-label="Admin sections">
            {inboxEnabled && <button type="button" onClick={() => (inboxInMessagesOn() ? openInboxInMessages(onClose) : navigate('office-inbox'))}
              aria-current={screen === 'office-inbox' ? (student ? 'location' : 'page') : undefined}>
              Inbox <OfficeInboxBadge count={inboxBadge.total} />
            </button>}
            {sections.map(([destination, label]) => (
              <button key={destination} type="button"
                aria-current={screen === destination ? (student ? 'location' : 'page') : undefined}
                onClick={() => navigate(destination)}>{label}</button>
            ))}
          </nav>
        )}
      </header>
      {sidebarEnabled ? (
        <div class="mima-admin-shell">
          <AdminSidebar
            nodes={sidebarNodes}
            activeScreen={screen}
            viewingStudent={!!student}
            mobileOpen={sidebarOpen}
            nested={sidebarNested}
            onCloseMobile={() => setSidebarOpen(false)}
            onSelect={(destination) => {
              // v1.14.102 (item 14): "Open items" is the bell's list: close Admin and open the bell's panel (same rows, same number)
              if (destination === 'open-items') { onClose(); notificationsOpen.value = true; return; }
              // v1.14.113 (MIMA_INBOX_IN_MESSAGES): the Inbox opens Messages filtered to the Admin Inbox
              if (destination === 'office-inbox' && inboxInMessagesOn()) { openInboxInMessages(onClose); return; }
              navigate(destination);
            }}
          />
          <main ref={mainPane} class={`mima-admin-shell-main${isTwoPaneView ? ' mima-admin-shell-main--two-pane' : ''}`} data-testid="admin-sidebar-main">
            <div class="mima-admin-shell-main-inner">{mainContent}</div>
          </main>
        </div>
      ) : (
        <main class={`mima-admin-wrap mima-admin-main${isTwoPaneView ? ' mima-admin-main--two-pane' : ''}`}>{mainContent}</main>
      )}
    </div>
  );
}

function MembershipList({ memberships }: { memberships: AdminMembership[] | null }) {
  if (memberships === null) return <p>Billing memberships are unavailable from the current Airtable base.</p>;
  if (!memberships.length) return <p class="mima-admin-empty">No memberships linked.</p>;
  return (
    <ul class="mima-admin-memberships">
      {memberships.map((membership) => (
        <li key={membership.id}>
          <div class="mima-admin-section-heading">
            <strong class="mima-admin-plan-name">{membership.name}</strong>
            <span>{membership.monthlyRate === null ? 'Rate not recorded' : `${dollars.format(membership.monthlyRate)} / month`}</span>
          </div>
          <p>{[membership.status, membership.billingSystem].filter(Boolean).join(' · ')}</p>
          <p>{membership.enrollments.length ? 'Covered enrollments' : 'No enrollments linked for this student.'}</p>
          {!!membership.enrollments.length && <ul>{membership.enrollments.map((entry) => (
            <li key={entry.id}>{entry.className} · {enrollmentPeriod(entry)}</li>
          ))}</ul>}
        </li>
      ))}
    </ul>
  );
}

function BillingBoard({ billing, onSelect }: {
  billing: AdminBilling;
  onSelect: (student: AdminStudentName) => void;
}) {
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(30);
  // Gabe 23 Nov 2026: active students only (enrolled, or still on an active membership); no extra filter.
  const visible = billing.students.filter((entry) => isActiveBillingStudent(entry) && entry.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <>
      <AdminStudentFilter value={filter} onInput={(value) => { setFilter(value); setLimit(30); }} />
      <div class="mima-admin-class-list">
        {visible.slice(0, limit).map((entry) => (
          <section class="mima-admin-panel mima-admin-billing-student" key={entry.id}>
            <h3><button class="mima-admin-link" onClick={() => onSelect(entry)}>{entry.name}</button></h3>
            <MembershipList memberships={entry.memberships} />
          </section>
        ))}
      </div>
      {!visible.length && <p class="mima-admin-empty">No students found.</p>}
      {visible.length > limit && <button onClick={() => setLimit(limit + 30)}>Show more students</button>}
    </>
  );
}

function enrollmentPeriod(entry: AdminEnrollment) {
  if (entry.firstDay && entry.lastDay) return `${formatAdminDate(entry.firstDay)} to ${formatAdminDate(entry.lastDay)}`;
  if (entry.firstDay) return `From ${formatAdminDate(entry.firstDay)}`;
  if (entry.lastDay) return `Through ${formatAdminDate(entry.lastDay)}`;
  return 'Dates not recorded';
}

const studentTabs = ['Overview', 'Enrollments', 'Attendance history'] as const;
type StudentTab = typeof studentTabs[number];

function StudentDetail({ student, session, onBack, onUnauthorized, enrollmentActions, externalRefresh = 0 }: {
  student: AdminStudentName & { enrollmentId?: string };
  session: AdminSession;
  onBack: () => void;
  onUnauthorized: () => void;
  enrollmentActions?: EnrollmentActionsContext;
  externalRefresh?: number;
}) {
  const [refresh, setRefresh] = useState(0);
  const [tab, setTab] = useState<StudentTab>(student.enrollmentId ? 'Enrollments' : 'Overview');
  const [pauseOpen, setPauseOpen] = useState(false);
  const [pauseNotice, setPauseNotice] = useState<string | null>(null);
  const pauseStatus = usePauseStudentStatus(session, onUnauthorized);
  const pauseEnabled = pauseStatus.data?.enabled === true;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  const { data, failed, errorStatus } = useAdminResource<AdminStudent>(`students/${student.id}`, session, refresh + externalRefresh, onUnauthorized);
  const profile = data;
  useEffect(() => {
    if (data && tab === 'Enrollments' && student.enrollmentId) document.getElementById(`admin-enrollment-${student.enrollmentId}`)?.scrollIntoView();
  }, [data, student.enrollmentId, tab]);

  return (
    <>
      <div class="mima-admin-profile-heading">
        <button class="mima-admin-back" type="button" aria-label="Back to list" onClick={onBack}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="m12 5-7 7 7 7M5 12h14" />
          </svg>
        </button>
        <div class="mima-admin-profile-title">
          <h2 tabIndex={-1} ref={title}>{profile?.name ?? student.name}</h2>
          {profile?.age != null && <span class="mima-admin-chip">Age {profile.age}</span>}
          {pauseEnabled && profile && profile.enrollments.length > 0 && (
            <button
              type="button"
              class="mima-pause-profile-btn"
              data-testid="student-detail-pause-btn"
              onClick={() => setPauseOpen(true)}
            >
              Pause student
            </button>
          )}
        </div>
      </div>
      {pauseNotice && (
        <p class="mima-pause-banner mima-pause-banner--ok" role="status">
          {pauseNotice}
        </p>
      )}
      {pauseEnabled && pauseOpen && profile && (
        <PauseStudentSheet
          student={{ id: profile.id, name: profile.name }}
          session={session}
          onClose={() => setPauseOpen(false)}
          onUnauthorized={onUnauthorized}
          onChanged={(message) => {
            setPauseNotice(message);
            clearAdminResourceCache();
            setRefresh((value) => value + 1);
          }}
        />
      )}
      {!profile ? failed ? <AdminReadError label="student details" status={errorStatus} onRetry={() => setRefresh((value) => value + 1)} />
        : <AdminLoading label="student details" /> : <>
        <div class="mima-admin-student-tabs" role="tablist" aria-label="Student detail">
          {studentTabs.map((label, index) => <button key={label} type="button" role="tab" id={`admin-student-tab-${index}`}
            aria-controls={`admin-student-panel-${index}`} aria-selected={tab === label} tabIndex={tab === label ? 0 : -1}
            onClick={() => setTab(label)} onKeyDown={(event) => {
              const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? studentTabs.length - 1
                : delta ? (index + delta + studentTabs.length) % studentTabs.length : -1;
              if (next < 0) return;
              event.preventDefault();
              setTab(studentTabs[next]);
              document.getElementById(`admin-student-tab-${next}`)?.focus();
            }}>{label}</button>)}
        </div>
        <div role="tabpanel" id={`admin-student-panel-${studentTabs.indexOf(tab)}`}
          aria-labelledby={`admin-student-tab-${studentTabs.indexOf(tab)}`} tabIndex={0}>
          {tab === 'Overview' ? <>
          {profile.status && <p>{profile.status}</p>}
          {profile.summary ? <StudentProfileSummary summary={profile.summary} /> : profile.rank && <p>{profile.rank}</p>}
          <section class="mima-admin-panel mima-admin-detail">
            <h2>Memberships</h2>
            <MembershipList memberships={profile.memberships} />
          </section>
          </> : tab === 'Enrollments'
            ? <StudentEnrollmentHistory profile={profile} focusEnrollment={student.enrollmentId} enrollmentActions={enrollmentActions} />
            : <StudentAttendanceHistory profile={profile} />}
        </div>
      </>}
    </>
  );
}
