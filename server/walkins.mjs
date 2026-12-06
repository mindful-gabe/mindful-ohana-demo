// v1.9.6 (read only): Office › "Added by hand" for Renee. Current_Attendances rows from the
// last 14 days that were added by hand (the iPad's Add student / walk-in, or any row with no enrollment_linked that the
// Zapier booking zap did not make), plus each student's last 90 days of rows and their Enrollments, so Renee can see
// who needs an enrollment, a link, or a follow-up. READ ONLY: nothing here writes, links, marks or texts anything.
// Never attendance_code, never phones.
import { flagOn } from './flagDefaults.mjs';
import { addDaysIso, detailKind, ENR, F, isCurrentEnrollment, isEnrolledValue, linkIds, SF, STU, WALKIN, WALKIN_SOURCE, NEW_STUDENT_SOURCE } from './mapping.mjs';
import { hstDateOf } from './office.mjs';

/** Days of "added by hand" rows (today and the 13 days before). */
export const WALKINS_DAYS = 14;
/** Days of history per flagged student. */
export const WALKINS_HISTORY_DAYS = 90;
/** At most this many students get a history read (keeps the function call short). */
export const WALKINS_MAX_STUDENTS = 60;
export const WALKINS_CACHE_MS = 5 * 60_000;

/** Current_Attendances fields this route reads (never attendance_code). */
export const walkInRowFields = (f = F) => [f.date, f.present, f.absent, f.student, f.studentName, f.nameText, f.detail, f.enrollment, f.classLink, WALKIN.source];
/** History rows: the same minus names and source. */
export const walkInHistoryFields = (f = F) => [f.date, f.present, f.absent, f.student, f.detail, f.enrollment, f.classLink];
export const WALKIN_STU_FIELDS = Object.freeze([SF.name, SF.type, SF.enrolled, STU.enrollments]);
export const WALKIN_ENR_FIELDS = Object.freeze([ENR.classLink, ENR.status, ENR.firstDay, ENR.lastDay]);

/** Rows with no enrollment_linked in the last ~15 days (a day of margin each side; the server keeps exact HST dates). */
export function walkInsFormula() {
  return `AND(IS_AFTER({attendance_date}, DATEADD(TODAY(), ${-(WALKINS_DAYS + 1)}, 'days')), IS_BEFORE({attendance_date}, DATEADD(TODAY(), 2, 'days')), ARRAYJOIN({enrollment_linked})="")`;
}

/** 90 days of rows for these name fragments (the caller keeps only rows linked to the exact student ID). */
export function walkInHistoryFormula(fragments) {
  const ok = (fragments || []).filter((f) => typeof f === 'string' && /^[\p{L}\p{M} .'’-]+$/u.test(f) && !/["\\]/.test(f));
  if (!ok.length) return null;
  const recent = `IS_AFTER({attendance_date}, DATEADD(TODAY(), ${-(WALKINS_HISTORY_DAYS + 1)}, 'days'))`;
  return `AND(${recent}, OR(${ok.map((f) => `FIND("${f}", ARRAYJOIN({student_linked}))`).join(', ')}))`;
}

const str = (v) => (typeof v === 'string' ? v.trim() : Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : x?.name ?? '')).filter(Boolean).join(', ').trim() : typeof v === 'number' ? String(v) : '');
const dateOf = (v) => (v ? String(Array.isArray(v) ? v[0] : v).slice(0, 10) : '');

/** Who made the row, from the source field: 'ipad' (Add student / walk-in), 'zapier' (booking zap) or 'other'. */
export function sourceOf(v) {
  const s = str(v);
  if (s === WALKIN_SOURCE || s === NEW_STUDENT_SOURCE || /ipad attendance app/i.test(s)) return 'ipad';
  if (/zapier/i.test(s)) return 'zapier';
  return 'other';
}

/**
 * One Current_Attendances record -> a flagged row, or null when it is not "added by hand":
 * outside the window, linked to an enrollment, hidden / staff / paused, or a row the Zapier booking zap made
 * (those are bookings, already in Pipeline). Rows with no Students link are kept (Renee needs to fix those).
 */
export function walkInRowOf(rec, today, F_ = F) {
  const F = F_;
  const x = rec.fields || {};
  const date = dateOf(x[F.date]);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today || date < addDaysIso(today, -(WALKINS_DAYS - 1))) return null;
  if (linkIds(x[F.enrollment]).length) return null;
  const detail = str(x[F.detail]);
  const kind = detailKind(detail);
  if (kind === 'hide' || kind === 'staff' || kind === 'paused') return null;
  const source = sourceOf(x[WALKIN.source]);
  if (source === 'zapier') return null;
  const studentId = linkIds(x[F.student])[0] ?? null;
  return {
    id: rec.id,
    date,
    studentId,
    name: str(x[F.studentName]) || str(x[F.nameText]) || 'No name',
    classId: linkIds(x[F.classLink])[0] ?? null,
    detail: detail || null,
    present: x[F.present] === true,
    absent: x[F.present] !== true && x[F.absent] === true,
    source,
    createdAt: typeof rec.createdTime === 'string' ? rec.createdTime : null,
  };
}

/** History rows -> { studentId: [[date, classId, detail, present, absent, linked], ...] } (exact ID, 90 days, deduped). */
export function walkInHistory(records, studentIds, today, F_ = F) {
  const F = F_;
  const want = new Set(studentIds);
  const from = addDaysIso(today, -(WALKINS_HISTORY_DAYS - 1));
  const out = {};
  const seen = new Set();
  for (const r of records || []) {
    const x = r.fields || {};
    const d = dateOf(x[F.date]);
    if (!d || d < from || d > today) continue;
    const detail = str(x[F.detail]);
    const kind = detailKind(detail);
    if (kind === 'hide' || kind === 'staff') continue;
    const cls = linkIds(x[F.classLink])[0] ?? '';
    for (const sid of linkIds(x[F.student])) {
      if (!want.has(sid)) continue;
      const key = `${sid}:${cls}:${d}`;
      const present = x[F.present] === true;
      if (seen.has(key)) {
        if (present) for (const ev of out[sid]) if (ev[0] === d && ev[1] === cls) (ev[3] = 1), (ev[4] = 0);
        continue;
      }
      seen.add(key);
      (out[sid] ||= []).push([d, cls, detail, present ? 1 : 0, !present && x[F.absent] === true ? 1 : 0, linkIds(x[F.enrollment]).length ? 1 : 0]);
    }
  }
  for (const list of Object.values(out)) list.sort((a, b) => a[0].localeCompare(b[0]));
  return out;
}

export function walkInStudentOf(rec) {
  const f = rec.fields || {};
  const types = Array.isArray(f[SF.type]) ? f[SF.type].map(String) : str(f[SF.type]) ? [str(f[SF.type])] : [];
  return { id: rec.id, name: str(f[SF.name]) || 'Unnamed', types, enrolled: isEnrolledValue(f[SF.enrolled]), enrollmentIds: linkIds(f[STU.enrollments]) };
}

export function walkInEnrollmentOf(rec, studentId, today) {
  const f = rec.fields || {};
  const status = str(f[ENR.status]);
  const lastDay = dateOf(f[ENR.lastDay]) || null;
  return {
    id: rec.id,
    studentId,
    classId: linkIds(f[ENR.classLink])[0] ?? null,
    status: status || null,
    firstDay: dateOf(f[ENR.firstDay]) || null,
    lastDay,
    current: isCurrentEnrollment(status, lastDay, today),
  };
}

/** HST date of an ISO timestamp (createdTime), for the "added on" line. */
export const createdDay = (iso) => hstDateOf(iso);

/** TEST: on unless MIMA_OFFICE_WALKINS=0. Production: only with MIMA_OFFICE_WALKINS=1. */
// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function officeWalkInsEnabled(env = {}, profile = 'test') {
  return flagOn(env, 'MIMA_OFFICE_WALKINS', profile !== 'production');
}
