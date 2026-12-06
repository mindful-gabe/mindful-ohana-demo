import { clockNotice } from '../state/clockNotice';
import { BusyPill } from './BusyPill';
import { installCoachResume, restoreCoachResume } from '../state/coachResume';
import { clockV2On } from '../state/payrollClock';
import { officeStatus } from '../state/office';
import { startNotifications } from '../state/notifications';
import { NotificationsPanel } from './Notifications';
import { ClockNoticePopup } from './ClockNotice';
import { useEffect, useState } from 'preact/hooks';
import { startDetailPrefetch } from '../state/detailPrefetch';
import { startCardRates } from '../state/cardRates';
import { introPlayed, openOnUpcomingClass, route, startApp, unlocked, unlockWithPin, setSignInHook } from '../state/store';
import { initTimeClock, staffPin, startSignInGate, timeEntriesSession } from '../state/timeClock';
import { AddStudentSheet } from './AddStudentSheet';
import { BeltReferenceSheet } from './BeltReference';
import { CoachGate, StaffPinOverlay, TimeEntriesScreen } from './CoachClock';
import { CoachView, StudentView } from './DetailViews';
import { startOfficeStatusRefresh } from '../state/officeStatusRefresh';
import { EnvBadge, Footer } from './Footer';
import { appEnvironment, ensureEnvironmentLoaded } from '../state/environment';
import { NoticeOverlay } from './Notice';
import { AdminSheet, LinkFallbackSheet, PinPromptOverlay, TestToolsSheet, Toast } from './Overlays';
import { ConfirmCard, DraftReviewSheet, InboxPanel } from './Inbox';
import { UpdatePrompt } from './UpdateBanner';
import { IntroSequence } from './IntroSequence';
import { LogoMark } from './BrandMark';
import { studio } from '../config/studio';
import { PhotoCrop } from './PhotoCrop';
import { ShareDirectory } from './ShareDirectory';
import { PurchaseSheet } from './PurchaseSheet';
import { StorePicker } from './StorePicker';
import { startUpdateListener, updateAtSignIn } from '../state/appUpdate';
import { startOverdueWatch } from '../state/overdue';
import { heldCoachWrites, persistQueue } from '../sync/syncEngine';
import { wireUpdateGuard } from './NewVersionBanner';
import { PinPad } from './PinPad';
import { startBackNav } from '../platform/backNav';
import { RosterScreen } from './RosterScreen';
import { startPhoneSignIn } from '../state/phoneSignIn';
import { enterCoachModeOnPhoneLaunch, enterStudentCheckInOnSignIn, startRosterModes } from '../state/rosterMode';
import { CompleteConfirmSheet, MarkChangeSheet, UnlockChoiceSheet } from './Tabs';
import { AttendanceCoachView, AttendanceInfoView, DetailChangeConfirm, HideConfirmSheet } from './AttendanceViews';
import { StudentPickerSheet } from './StudentPicker';
import { PlaceholderConvertSheet } from './PlaceholderConvertSheet';
import { PlaceholderResolveSheet } from './PlaceholderResolveSheet';
import { EndOfDayBanner, MessagesSheet, ReviewSignInSheet } from './Messages';
import { ParentTextSheet } from './ParentContact';
import { FeedbackSheet } from './FeedbackSheet';
import { PayrollSheet } from './PayrollClock';
import { PersonalPinSheet } from './PersonalPinSheet';
import { OfficeSheet } from './Office';
import { OfficePrintSheet } from './OfficePrint';
import { RetentionSheet } from './Retention';
import { PromotionsSheet } from './Promotions';
import { AdminHubSheet } from './AdminHub';
import { ActionItemsBadgeLoader } from './ActionItems';
import { closePromotions } from '../state/promotions';
import { LostFoundSheet } from './LostFound';
import { closeLostFound } from '../state/lostFound';
import { retentionOpen, startRetentionHints } from '../state/retention';
import { loadOfficeStatus, officeOpen } from '../state/office';
import { startMessages } from '../state/messages';
import { startMoveOfDay } from '../state/moveOfDay';
import { startRatings } from '../state/ratings';
import { TEST_MODE } from '../api';
import { v15 } from '../config/v15';
import { ClockInReminder } from './ClockInReminder';
import { ChangePinSheet, CoachLoginPanel, PinSuggestion } from './CoachLogin';
import { loadLoginCoaches, loginCoaches, loginCoachesError, offlineCoachSignInNotice, openWithDeviceTrust, startIpadCoachSignIn, startOfflineCoachRefresh } from '../state/coachLogin';

import { offlineCoachEnabled } from '../state/offlineCoach';

export function LockScreen() {
  const [studioUnlock, setStudioUnlock] = useState(false);
  // v1.14.25: the coach names, fetched only when the login is really on screen (an open-access device never asks)
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!loginCoaches.value) void loadLoginCoaches().finally(() => setAsked(true));
    else setAsked(true);
  }, []);
  if (!asked) return <div class="app-splash" aria-busy="true" aria-label="Opening" />;
  return (
    <div class={offlineCoachEnabled.value ? 'lockscreen lockscreen--offline-coach' : 'lockscreen'}>
      {/* v1.14.65 (Gemini review 11462): the TEST badge on the lock screen too (from the server, never the hostname) */}
      <LockEnvBadge />
      <div class="lockscreen__brand">
        <LogoMark className="lockscreen__logo" title={studio.name} />
        <div class="brand-wordmark brand-wordmark--lock">
          <div class="brand-wordmark__name">{studio.branding.wordmark}</div>
          <div class="brand-wordmark__tagline">{studio.branding.tagline}</div>
        </div>
      </div>
      <div>
        {/* v1.14.25 (Gabe 22 Nov): the coach login (name + own PIN) replaces the studio passcode; the passcode pad stays
            only as the fallback for a site with no personal coach PINs set up. */}
        {/* v1.14.100 (CALAHR item 13): the coach names did not load: say so, with Try again (the studio passcode still works) */}
        {!loginCoaches.value && loginCoachesError.value && (
          <div class="lockscreen__coach-error" role="alert" data-testid="login-coaches-error">
            <p>{loginCoachesError.value}</p>
            <button type="button" class="msg-btn msg-btn--primary" data-testid="login-coaches-retry" onClick={() => void loadLoginCoaches()}>Try again</button>
          </div>
        )}
        {offlineCoachSignInNotice.value && <p class="lockscreen__offline-notice" role="alert">{offlineCoachSignInNotice.value}</p>}
        {loginCoaches.value && !studioUnlock ? (
          <CoachLoginPanel onStudioUnlock={offlineCoachEnabled.value ? () => setStudioUnlock(true) : undefined} />
        ) : (
          <PinPad title="Enter Studio Passcode" maxLength={8} onSubmit={unlockWithPin} dotCount={offlineCoachEnabled.value ? 6 : undefined}
            onCancel={studioUnlock ? () => setStudioUnlock(false) : undefined} />
        )}
        <div class="lockscreen__test">
          {TEST_MODE && <span class="testmode">TEST MODE — not writing to live roster</span>}
          <UpdatePrompt variant="lock" />
        </div>
      </div>
    </div>
  );
}

/** v1.14.65: the lock screen shows the TEST badge (only on TEST; LIVE shows nothing here). */
export function LockEnvBadge() {
  ensureEnvironmentLoaded();
  if (appEnvironment.value !== 'test') return null;
  return <div class="lockscreen__env" data-testid="lock-env-badge"><EnvBadge /></div>;
}

export function App() {

  // Platform phase 3: the laser-etch intro is MiMA's logo; a studio with a monogram starts at the lock screen.
  const [showIntro, setShowIntro] = useState(() => !introPlayed.value && studio.branding.logo.kind === 'svg-path');

  useEffect(() => {
    // v1.7.8: a newer build activates by itself before sign-in, when nothing is waiting to sync.
    // Only while the iPad is still on the studio passcode lock (start-up / between sessions): a reload then
    // loses nothing. Once signed in, a new build waits for the Update pill (never a reload mid-class).
    // Platform phase 2: also while signed in, but only with nothing queued, no coach screen and no modal open
    // (src/platform/updateGuard.ts). The roster shows a "New version, tap to update" banner until then.
    wireUpdateGuard();
    installCoachResume();
    startUpdateListener();
    // v1.14.27 (Gabe item 3): browser Back stays inside the app and never signs out. Open screens step back on their own
    // (Admin, ...); otherwise Back returns to the roster, and at the roster it stays there.
    startBackNav(() => {
      if (route.value.name !== 'roster') route.value = { name: 'roster' };
    });
    // v1.14: at sign-in a waiting new version is applied with no prompt (the queue is saved first).
    setSignInHook(() => void updateAtSignIn(persistQueue));
    return startOfflineCoachRefresh();
  }, []);

  useEffect(() => {
    if (unlocked.value) {
      startApp();
      enterStudentCheckInOnSignIn(); // v1.5.1-dev: always open in Student check-in
      restoreCoachResume(); // v1.14.52 (CALAHR round 4, item 7): Coach Mode survives the app's own update reload
      startPhoneSignIn(); // v1.14.2 (Gabe t314u): phones sign in once with the coach's own PIN
      void startIpadCoachSignIn(); // v1.14.25 (Gabe 22 Nov): iPad Coach Mode = "Who are you?" + the coach's own PIN (one PIN each)
      void enterCoachModeOnPhoneLaunch(); // v1.12.9 (Gabe t290u): phones open in Coach mode (coach PIN asked; iPads unchanged)
      if (v15.clockInSuggested) startSignInGate(); // v1.5.1-dev: Clock In Suggested first, then Student check-in
      startRosterModes(); // v1.5.0-dev: Student check-in / Coach / Attendance completed
      startOverdueWatch(); // v1.14.2 (Gabe t309u): beeps at minute 40-44, next class at 45
      startCardRates(); // v1.7.7: both percentages on every card in Coach mode
      startDetailPrefetch(); // v1.10.2: load every student's details in the background so a tap opens instantly
      startNotifications();
      startMessages(); // v1.8.0: trial follow-up texts when a class is marked complete
      startMoveOfDay(); // v1.12.0 (Gabe t268u): Move of the Day stars
      startRatings(); // v1.13.0 (Gabe t291u): coach ratings
      void loadOfficeStatus().then(() => { if (!v15.attendanceOnly && !clockV2On()) void initTimeClock(); }); // v1.9.0 (§34): show the Office button only where the server has Office on
      startRetentionHints(); // v1.9.1 (§35): Coach-mode card chips (We miss you / Stripe check?)
      startOfficeStatusRefresh(); // v1.14.72: feature switches re-read on entering Coach Mode
      openOnUpcomingClass(); // every open (launch or passcode): today's next upcoming class
    } else {
      // Locking the iPad also closes the clock-in pad and the admin Time entries screen.
      clockNotice.value = null;
      staffPin.value = null;
      timeEntriesSession.value = null;
      officeOpen.value = false; // v1.9.0: locking the iPad closes Office
      retentionOpen.value = false; // v1.9.1: and Check-ins
      closePromotions(); // v1.10.0: and Promotions (a pending Undo window is cancelled, nothing written)
      closeLostFound(); // v1.9.3: and Left-behind items
    }
  }, [unlocked.value]);

  // v1.14.13 (Gabe: "tired of entering codes"): a trusted device opens straight into the app (the intro, then the roster).
  // Until that check is done the passcode screen is not shown, so a trusted device never flashes it.
  const [trustChecked, setTrustChecked] = useState(() => unlocked.value);
  useEffect(() => {
    if (unlocked.value) return;
    void openWithDeviceTrust().finally(() => setTrustChecked(true));
  }, []);

  const r = route.value;
  const endIntro = () => {
    introPlayed.value = true;
    setShowIntro(false);
  };
  return (
    <>
      {/* v1.14.19 (Gabe item 1): the intro plays OVER the app (already rendered underneath), so its drop can land exactly on
          the header logo; the app's own logo is then under it, same place and size. */}
      {showIntro && <IntroSequence onDone={endIntro} />}
      {!unlocked.value ? (
        trustChecked ? <LockScreen /> : <div class="app-splash" aria-busy="true" aria-label="Opening" />
      ) : (
        <>
          {heldCoachWrites.value.map(({ key, name, marks, changes }) => (
            <div key={key} class="stale-banner" role="status">
              {marks > 0 && <span>{marks} {marks === 1 ? 'mark' : 'marks'} saved from {name}, sign in as them to send.</span>}
              {changes > 0 && <span>{changes} {changes === 1 ? 'other change' : 'other changes'} saved from {name}, sign in as them to send.</span>}
            </div>
          ))}
          {(r.name === 'roster' || v15.attendanceOnly) && <RosterScreen />}
          {!v15.attendanceOnly && r.name === 'coach' && <CoachView key={r.rowId} rowId={r.rowId} />}
          {!v15.attendanceOnly && r.name === 'student' && <StudentView key={r.rowId} rowId={r.rowId} />}
          {/* v1.6.0: card "i" / gear views in the attendance-only build (sheets over the roster). */}
          {v15.attendanceOnly && r.name === 'student' && <AttendanceInfoView key={r.rowId} rowId={r.rowId} />}
          {v15.attendanceOnly && r.name === 'coach' && <AttendanceCoachView key={r.rowId} rowId={r.rowId} />}
          <Footer />
          {officeStatus.value && !clockV2On() && v15.clockInSuggested && (v15.attendanceOnly ? <ClockInReminder /> : <CoachGate />)}
          <StaffPinOverlay />
          <TimeEntriesScreen />
          <BeltReferenceSheet />
          <UnlockChoiceSheet />
          <NoticeOverlay />
          {!v15.attendanceOnly && <AddStudentSheet />}
          <LinkFallbackSheet />
          {TEST_MODE && <TestToolsSheet />}
          {TEST_MODE && <AdminSheet />}
          <PinPromptOverlay />
          <Toast />
          <BusyPill />
          {!clockV2On() && !v15.attendanceOnly && <InboxPanel />}
          <DraftReviewSheet />
          <CompleteConfirmSheet />
          <MarkChangeSheet />
          <HideConfirmSheet />
          <DetailChangeConfirm />
          <StudentPickerSheet />
          <PlaceholderConvertSheet />
          <PlaceholderResolveSheet />
          <OfficeSheet />
          <OfficePrintSheet />
          <RetentionSheet />
          <PromotionsSheet />
          <AdminHubSheet />
          <ActionItemsBadgeLoader />
          <LostFoundSheet />
          <MessagesSheet />
          <ReviewSignInSheet />
          <EndOfDayBanner />
          <StorePicker />
          <ParentTextSheet />
          <FeedbackSheet />
          <PayrollSheet />
          <ClockNoticePopup />
          <NotificationsPanel />
          <PersonalPinSheet />
          <PinSuggestion />
        </>
      )}
      {/* v1.14.25: "Change my PIN" works at the login (locked) and in Coach Mode */}
      <ChangePinSheet />
      <ConfirmCard />
      <PhotoCrop />
      <ShareDirectory />
      <PurchaseSheet />
    </>
  );
}
