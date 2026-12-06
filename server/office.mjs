// v1.9.0: Office mode for Renee (admin). READ ONLY from Airtable: Students prospects / due actions and
// recent Notes_To_Renee. Nothing here writes; Renee's "done" marks stay on the iPad as drafts until Gabe approves
// the write path.
import { flagOn } from './flagDefaults.mjs';
import { ENROLLED_FIELD, isEnrolledValue, STUDENTS_TABLE } from './mapping.mjs';
import { serverStudioTz } from './studioTime.mjs';

export const NOTES_TO_RENEE_TABLE = 'tblDemodqGuglhXId';

/** Students fields Office reads (field IDs; never attendance_code, never writes). */
export const OFFICE_STU = Object.freeze({
  name: 'fldDemoanOklPBrtX',
  first: 'fldDemoGBkxrkzESK',
  last: 'fldDemoDfDwqWDFou',
  age: 'fldDemoWdXjjjACku',
  enrolled: ENROLLED_FIELD,
  type: 'fldDemoOpchgloHXk',
  warmth: 'fldDemocfJhMgxepi',
  temp: 'fldDemoreanKaGmSX',
  leadSource: 'fldDemoBgPTeWAYER',
  inquiry: 'fldDemoOQqViGigBC',
  trialDate: 'fldDemoOKKOcqRzqp',
  trialing: 'fldDemoMartlpaRAu',
  actionNeeded: 'fldDemoKUIYiYQvKm',
  actionNeededBy: 'fldDemoTpWhZnqjhK',
  lastActionOn: 'fldDemoegAMLchREo',
  recordAction: 'fldDemoUmAcuYZJPr',
  commNote: 'fldDemoZTYAemPPRA',
  created: 'fldDemoWUMzJZahvu',
  interest: 'fldDemoQWacMQsCZB',
  classes: 'fldDemoAYecOvuVAT',
  gender: 'fldDemoLJnijOUpbs',
});
export const NTK = Object.freeze({
  title: 'fldDemoPbKFKcFuJy',
  regarding: 'fldDemoiGEXGsNYSF',
  byGabe: 'fldDemoqXFCATjYtO',
  byRenee: 'fldDemoIkSkaPWVte',
  status: 'fldDemoLknrREksdN',
  modified: 'fldDemozCHqNTWZTp',
});

/**
 * Who Office lists. Airtable formulas use field NAMES; the server re-checks every record in JS (officeKeep), so a
 * renamed field can only make the list shorter, never show the wrong people.
 */
export const OFFICE_FORMULA = `OR(AND(FIND("active prospect", {type_student_or_prospect}&""), NOT(FIND("inactive prospect", {type_student_or_prospect}&""))), FIND("scheduled prospect", {type_student_or_prospect}&""), {Trialing}, AND({action_needed_by}&"" != "", IS_BEFORE({action_needed_by}, DATEADD(TODAY(), 15, 'days'))), AND({Trial Date}&"" != "", IS_AFTER({Trial Date}, DATEADD(TODAY(), -35, 'days'))))`;
export const NTK_FORMULA = `IS_AFTER(LAST_MODIFIED_TIME(), DATEADD(TODAY(), -45, 'days'))`;

export function hstDateOf(v, tz = serverStudioTz()) {
  if (typeof v !== 'string' || !v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(ms));
}
const str = (v) => (typeof v === 'string' ? v.trim() : Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(', ').trim() : typeof v === 'number' ? String(v) : '');
const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : typeof v === 'string' && v ? [v] : []);
const tail = (s, n) => (s.length > n ? `…${s.slice(-n)}` : s);

export function isProspectType(types) {
  return types.some((t) => (t.includes('active prospect') && !t.includes('inactive prospect')) || t.includes('scheduled prospect'));
}

/** Students record -> Office item (no phones; guardians are read one student at a time when Renee drafts a text). */
export function officeItemOf(rec, todayHst) {
  const f = rec.fields || {};
  const types = list(f[OFFICE_STU.type]);
  const actionBy = hstDateOf(str(f[OFFICE_STU.actionNeededBy]));
  const trialDate = hstDateOf(str(f[OFFICE_STU.trialDate]));
  return {
    id: rec.id,
    name: str(f[OFFICE_STU.name]) || [str(f[OFFICE_STU.first]), str(f[OFFICE_STU.last])].filter(Boolean).join(' ') || 'Unnamed',
    firstName: str(f[OFFICE_STU.first]) || null,
    lastName: str(f[OFFICE_STU.last]) || null,
    age: str(f[OFFICE_STU.age]) || null,
    enrolled: isEnrolledValue(f[OFFICE_STU.enrolled]),
    types,
    prospect: isProspectType(types),
    warmth: str(f[OFFICE_STU.warmth]) || null,
    temp: str(f[OFFICE_STU.temp]) || null,
    leadSource: str(f[OFFICE_STU.leadSource]) || null,
    inquiryDate: hstDateOf(str(f[OFFICE_STU.inquiry])),
    trialDate,
    trialing: f[OFFICE_STU.trialing] === true,
    actionNeeded: str(f[OFFICE_STU.actionNeeded]) || null,
    actionNeededBy: actionBy,
    lastActionAt: str(f[OFFICE_STU.lastActionOn]) || null,
    lastActionOn: hstDateOf(str(f[OFFICE_STU.lastActionOn])),
    lastActionType: str(f[OFFICE_STU.recordAction]) || null,
    commNote: tail(str(f[OFFICE_STU.commNote]), 400) || null,
    createdOn: hstDateOf(str(f[OFFICE_STU.created])),
    interest: tail(str(f[OFFICE_STU.interest]), 200) || null,
    classes: list(f[OFFICE_STU.classes]).slice(0, 6),
    gender: str(f[OFFICE_STU.gender]) || null,
    todayHst,
  };
}

/** The JS re-check of OFFICE_FORMULA (also what the fake Airtable relies on). */
export function officeKeep(item, todayHst) {
  if (item.types.some((t) => t.startsWith('NEVER CONTACT'))) return false;
  if (item.prospect || item.trialing) return true;
  if (item.actionNeededBy && item.actionNeededBy <= addDaysIso(todayHst, 14)) return true;
  if (item.trialDate && item.trialDate >= addDaysIso(todayHst, -35)) return true;
  return false;
}
function addDaysIso(d, n) {
  const t = Date.parse(`${d}T12:00:00Z`) + n * 86400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export function noteToReneeOf(rec) {
  const f = rec.fields || {};
  const status = str(f[NTK.status]) || null;
  return {
    id: rec.id,
    title: str(f[NTK.title]) || str(f[NTK.regarding]) || 'Note',
    regarding: str(f[NTK.regarding]) || null,
    byGabe: tail(str(f[NTK.byGabe]), 600) || null,
    byRenee: tail(str(f[NTK.byRenee]), 600) || null,
    status,
    open: !status || !/done|complete|closed|resolved|archiv/i.test(status),
    modifiedOn: hstDateOf(str(f[NTK.modified])),
  };
}

/** On by config: TEST profile on unless MIMA_OFFICE=0; production only with MIMA_OFFICE=1. */
// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function officeEnabled(env, profile) {
  return flagOn(env, 'MIMA_OFFICE', profile !== 'production');
}

export { STUDENTS_TABLE };
