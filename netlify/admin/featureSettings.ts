// @ts-expect-error existing server module is plain JavaScript
import { PROFILES } from '../../server/config.mjs';
import { flagDefaultsOn, flagOn, officeInboxFlagOn } from '../../server/flagDefaults.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { adminPinsEnabled } from '../../server/adminPins.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { actionItemsEnabled, actionItemsQuoEnabled, actionItemsRedraftEnabled, actionItemsWritesEnabled, sendAllowlistSummary } from '../../server/actionItems.mjs';
import { adminHubEnabled } from '../../server/adminAccess.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { coachNotesEnabled } from '../../server/coachNotes.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { payrollClockEnabled } from '../../server/payrollClock.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { anyCoachClockEnabled } from '../../server/clockV2.mjs';
import { starMenuEnabled } from '../../server/starMenu.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { offlineCoachPasscodesEnabled } from '../../server/offlineCoach.mjs';
import { signInCoachModeEnabled } from '../../server/signInCoachMode.mjs';
import { coachMenuNestedEnabled } from '../../server/coachMenuNested.mjs';
import { pastEditSessionEnabled } from '../../server/pastEditSession.mjs';
import { adminSidebarNestedEnabled } from '../../server/adminSidebarNested.mjs';
import { billingJobsEnabled } from './billingJobs';
import { pauseStudentEnabled } from './pauseStudent';
import { adminHomeEnabled } from './adminHome';
import { adminPersonLineEnabled } from './adminPersonLine';
import { familiesDirectoryEnabled } from './familiesDirectory';
import { priceListEnabled } from '../../server/priceList.mjs';
import { promoEligibilityEnabled } from '../../server/promoEligibility.mjs';
import { contractorAppEnabled } from '../../server/contractorApp.mjs';
import { addStudentPlannedEnabled } from '../../server/addStudentPlanned.mjs';
import { inboxInMessagesEnabled } from '../../server/inboxInMessages.mjs';
import { adminTwoPaneEnabled } from '../../server/adminTwoPane.mjs';
import { contactShareEnabled } from '../../server/contactShare.mjs';
import { contactShareViewEnabled, parentEnrollSearchEnabled, pausedChipEnabled } from '../../server/attendanceLeftovers.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { autochargeOnYesEnabled } from '../../server/ownerApproval.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { promotionUndoEnabled, promotionWritesEnabled, sotmEnabled, sotmWritesEnabled } from '../../server/promotions.mjs';
import type { AdminFeatureSettings } from '../../src/admin/directoryTypes';

type Profile = 'test' | 'production';
type FlagReader = (env: NodeJS.ProcessEnv, profile: Profile, baseId: string) => boolean;

const flag = (name: string, previouslyOnInTest = false): FlagReader =>
  (env, profile) => flagOn(env, name, previouslyOnInTest && profile === 'test');

const officeFlag = (name: string, previouslyOnInTest = true): FlagReader =>
  (env, profile, baseId) => office(env, profile, baseId) && flag(name, previouslyOnInTest)(env, profile, baseId);
const office = flag('MIMA_OFFICE', true);

// Only values computed by these readers reach the response. Keep the registry
// explicit so config values and environment variables cannot pass through it.
const flags: [name: string, label: string, read: FlagReader][] = [
  ['MIMA_ADMIN_APP', 'Admin app', flag('MIMA_ADMIN_APP')],
  ['MIMA_OPEN_ACCESS', 'Open access for student check-in', (env) => String(env.MIMA_OPEN_ACCESS ?? '1').trim() !== '0'],
  ['MIMA_OFFICE', 'Admin screens', office],
  ['MIMA_OFFICE_TODAY', 'Admin today', officeFlag('MIMA_OFFICE_TODAY')],
  ['MIMA_OFFICE_MEMBERSHIPS', 'Admin memberships', officeFlag('MIMA_OFFICE_MEMBERSHIPS')],
  ['MIMA_OFFICE_WALKINS', 'Admin walk-ins', officeFlag('MIMA_OFFICE_WALKINS')],
  ['MIMA_OFFICE_PRINT', 'Admin print', officeFlag('MIMA_OFFICE_PRINT')],
  ['MIMA_OFFICE_SIGNIN', 'Class sign-in sheets', officeFlag('MIMA_OFFICE_SIGNIN')],
  ['MIMA_OFFICE_BELTS', 'Belt review sheets', officeFlag('MIMA_OFFICE_BELTS')],
  ['MIMA_OFFICE_WRITES', 'Admin student edits', officeFlag('MIMA_OFFICE_WRITES', false)],
  ['MIMA_OFFICE_INBOX', 'Admin Inbox', (env) => officeInboxFlagOn(env)],
  ['MIMA_ADMIN_PINS', 'Admin access controls', adminPinsEnabled],
  ['MIMA_ADMIN_HUB', 'One Admin tile for every coach (Check-ins, Promotions, Messages)', adminHubEnabled],
  ['MIMA_ACTION_ITEMS', 'Messages: Airtable Action Items (read)', actionItemsEnabled],
  ['MIMA_ACTION_ITEMS_WRITES', 'Messages: Action Items edits in Airtable (Save, Request send, Action, Close, Undo; exactly "1"; TEST or LIVE)', (env) => actionItemsWritesEnabled(env)],
  // ON = at least one valid number listed. Only set/unset (and, in the flags view, a count) is ever shown, never the numbers.
  ['MIMA_ACTION_ITEMS_SEND_ALLOWLIST', 'Messages: Request send only to guardians on the send allowlist (OPEN = every valid number, LIVE only; unset = Send blocked)', (env, profile) => sendAllowlistSummary(env, profile).set],
  ['MIMA_ACTION_ITEMS_REDRAFT', 'Messages: Redraft replaces the suggested reply (old one kept in the AI chat log; TEST writes only)', (env, profile) => actionItemsRedraftEnabled(env, profile)],
  ['MIMA_ACTION_ITEMS_QUO', 'Messages: Quo text history in Action Items (read only, TEST only)', (env, profile) => actionItemsQuoEnabled(env, profile)],
  ['MIMA_RETENTION', 'Retention', flag('MIMA_RETENTION', true)],
  ['MIMA_LOST_FOUND', 'Lost & Found', flag('MIMA_LOST_FOUND', true)],
  ['MIMA_COACH_PROMOTIONS', 'Coach promotions', flag('MIMA_COACH_PROMOTIONS', true)],
  ['MIMA_PROMOTION_WRITES', 'Record promotions', promotionWritesEnabled],
  ['MIMA_PROMOTION_UNDO', 'Undo promotions (LIVE confirmation required)', promotionUndoEnabled],
  ['MIMA_SOTM', 'Student of the Month', sotmEnabled],
  ['MIMA_SOTM_WRITES', 'Save Student of the Month to Airtable', sotmWritesEnabled],
  ['MIMA_PLACEHOLDER_CONVERT', 'Convert placeholder bookings', flag('MIMA_PLACEHOLDER_CONVERT', true)],
  ['MIMA_PLACEHOLDER_RESOLVE', 'Relink placeholder bookings', flag('MIMA_PLACEHOLDER_RESOLVE', true)],
  ['MIMA_DETAIL_EDIT', 'Edit attendance detail', flag('MIMA_DETAIL_EDIT')],
  ['MIMA_ROLLING_GENERATE', 'Generate attendance rows', (env) => String(env.MIMA_ROLLING_GENERATE ?? '').trim() === '1'],
  ['MIMA_COACH_NOTES', 'Coach notes', coachNotesEnabled],
  ['MIMA_PAYROLL_CLOCK', 'Coach time clock', payrollClockEnabled],
  ['MIMA_ANY_COACH_CLOCK', 'Any coach clocks in or out with their own PIN (Coach Mode unchanged)', (env, profile) => anyCoachClockEnabled(env, profile)],
  ['MIMA_PARENT_SMS', 'Parent texting', flag('MIMA_PARENT_SMS', true)],
  ['MIMA_PURCHASES', 'Purchases', flag('MIMA_PURCHASES', true)],
  ['MIMA_CONTACT_SHARE', 'Share My Contact Info (texts are drafts a coach sends by hand; LIVE only with =1)', (env, profile) => contactShareEnabled({ ...env, AIRTABLE_PROFILE: profile })],
  ['MIMA_CONTACT_SHARE_VIEW', 'Shared with you contact view in Student details (read only, PIN unlock; requires MIMA_CONTACT_SHARE)', (env, profile) => contactShareEnabled({ ...env, AIRTABLE_PROFILE: profile }) && contactShareViewEnabled(env, profile)],
  ['MIMA_PAUSED_CHIP', 'Paused until chip on roster cards and Student details', (env, profile) => pausedChipEnabled(env, profile)],
  ['MIMA_PARENT_ENROLL_SEARCH', 'Add student search includes current Parent Enrollment enrollments', (env, profile) => parentEnrollSearchEnabled(env, profile)],
  ['MIMA_OFFLINE_COACH_PASSCODES', 'Offline coach sign-in on studio-unlocked iPads (TEST only)', offlineCoachPasscodesEnabled],
  ['MIMA_SIGNIN_COACH_MODE', "iPad sign-in lands in Coach Mode (one PIN; off = Student Mode, Coach Mode asks again)", (env, profile) => signInCoachModeEnabled(env, profile)],
  ['MIMA_STAR_MENU', 'Star menu in Student details / Student view, with Purchase options (Coach Mode only)', (env, profile) => starMenuEnabled(env, profile)],
  ['MIMA_COACH_MENU_NESTED', 'Coach tools menu: at most 7 top-level options with a nested More list', (env, profile) => coachMenuNestedEnabled(env, profile)],
  ['MIMA_PAST_EDIT_SESSION', 'Past-date editing banner, finish & lock summary, and class-day calendar dots', (env, profile) => pastEditSessionEnabled(env, profile)],
  ['MIMA_ADMIN_SIDEBAR_NESTED', 'Admin sidebar: Renee order (<= 7 top-level items) with persisted nested More group', (env, profile) => adminSidebarNestedEnabled(env, profile)],
  ['MIMA_BILLING_JOBS', 'Billing: Spark Bot jobs queue in Admin (TEST dry run; nothing leaves the app without MIMA_BILLING_BOT_SECRET or MIMA_BILLING_WEBHOOK_URL)', (env, profile) => billingJobsEnabled(env, profile)],
  ['MIMA_PAUSE_STUDENT', 'Admin: Pause student (writes pause dates + hides future unmarked rows on the TEST base only; never deletes)', (env, profile) => pauseStudentEnabled(env, profile)],
  ['MIMA_ADMIN_HOME', 'Admin: unified home (Needs attention today, Today at a glance, 6 sections; Pay & hours behind a fresh PIN)', (env, profile) => adminHomeEnabled(env, profile)],
  ['MIMA_ADMIN_PERSON_LINE', 'Admin directories: roster person row (photo, belt image, Member since) in Students, Enrollments, Trials & Waitlist, and Pause Returns', (env, profile) => adminPersonLineEnabled(env, profile)],
  ['MIMA_ADD_STUDENT_PLANNED', 'Add student on planned (future) dates: an existing student is added ahead, unmarked (writes a Current_Attendances row)', (env, profile) => addStudentPlannedEnabled(env, profile)],
  ['MIMA_ADMIN_FAMILIES', 'Admin: Families directory (households, sibling cards with photos/belts/tenure, guardians and shared memberships; read only)', (env, profile) => familiesDirectoryEnabled(env, profile)],
  ['MIMA_CONTRACTOR_APP', 'Contractor app: weekly pay statement in My hours (own shifts only; read only)', (env, profile) => contractorAppEnabled(env, profile)],
  ['MIMA_PROMO_ELIGIBILITY', 'Promotions: eligibility (50% or more attendance over 60 days) on the board; read only', (env, profile) => promoEligibilityEnabled(env, profile)],
  ['MIMA_PRICE_LIST', 'Purchase: studio price list (src/config/priceList.ts) when Square has no price; labelled "price list"', (env, profile) => priceListEnabled(env, profile)],
  ['MIMA_INBOX_IN_MESSAGES', 'Admin sidebar Inbox opens Messages filtered to the Admin Inbox (the Inbox screen stays one tap away)', (env, profile) => inboxInMessagesEnabled(env, profile)],
  ['MIMA_ADMIN_TWO_PANE', 'Admin: two-pane Work Items and Admin Inbox (TEST only; reads/writes existing Airtable fields only, missing schema fields stubbed)', adminTwoPaneEnabled],
  ['MIMA_AUTOCHARGE_ON_YES', 'Automatic charge approval', autochargeOnYesEnabled],
  ['MIMA_NIGHTLY_BACKUP', 'Nightly backup', flag('MIMA_NIGHTLY_BACKUP')],
  ['MIMA_FLAG_DEFAULTS', 'Current feature defaults', flagDefaultsOn],
];

export function featureSettings(env: NodeJS.ProcessEnv, profile: Profile, baseId: string): AdminFeatureSettings {
  function readSite(read: FlagReader, site: Profile) {
    return site === profile ? read(env, profile, baseId) : read({}, site, PROFILES[site].baseId);
  }
  return {
    currentSite: profile === 'test' ? 'TEST' : 'LIVE',
    flags: flags.map(([name, label, read]) => ({ name, label, TEST: readSite(read, 'test'), LIVE: readSite(read, 'production') })),
  };
}
