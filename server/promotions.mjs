// v1.10.0 (Gabe, Nov 18 2026: "highest priority ... giving stripe promotions next week"): the coach Promotions screen.
// Field IDs checked against the live and TEST schemas (metadata read only, Nov 18 2026; same IDs in both bases).
//
// The live field mapping: the coach path is Current_Attendances.promoted? on today's row for that class.
// It runs wflDemocctuiaIoIX (sets promotion_event = Promoted), then wflDemotaJhDTPblA creates the Rank_Promotion_Events
// row, then Update Rank sets Students.current_rank from the row's promotion_to. A blank or "NA" promotion_to WIPES the
// rank (the September incident), so the tick is refused unless promotion_to holds exactly one real rank.
//
// Reads (coach session): Students whose static_is_promotion_due is filled and not "NO…", their next rank
// (static_promotion_suggested), today's Current_Attendances rows (present + promotion_to), and past Student of the
// Month events (Rank_Promotion_Events.promotion_event = "Awarded Student Of Month").
//
// Writes (each behind its own flag, coach session, server-side allowlist, never a rank field):
//  1. MIMA_PROMOTION_WRITES: PATCH ONE Current_Attendances row, ONE field: promoted? (checkbox) = true. Never false
//     (untick-to-undo needs its own GO). Airtable automations do the rest (event row + rank).
//  2. MIMA_SOTM_WRITES (TEST base only for now): CREATE ONE Rank_Promotion_Events row with ONLY promotion_date, student
//     and promotion_event = "Awarded Student Of Month". Never update_rank_automation, never promotion_from/_to, never
//     through Current_Attendances.promotion_event (automation wflDemotaJhDTPblA there can change ranks).
import { flagOn } from './flagDefaults.mjs';
import { ALLOWED_TEST_BASES, LIVE_BASE_ID } from './config.mjs';
import { UNDO_DUE_BEFORE_FIELDS_BY_BASE } from './studios/mima.promotionFields.mjs';
import { F, ROSTER_STUDENT_FIELDS, SF, isRecId, studentFactsOf } from './mapping.mjs';

export const RANKS_TABLE = 'tblDemooymDxDUFWC';
export const PROMOTION_EVENTS_TABLE = 'tblDemoffthqwnhEe'; // Rank_Promotion_Events

/** Students fields the Promotions screen reads (no phones, no notes, no billing). */
export const PROMO_STU = Object.freeze({
  name: SF.name, // student
  first: SF.first, // first_name
  enrolled: SF.enrolled, // enrolled?
  rankText: SF.rank, // rank as a text field (formula)
  rankLink: 'fldDemoEvnitxFqnl', // current_rank (link -> Ranks); read only, compared before/after a tick
  due: 'fldDemomufgWmXBbu', // static_is_promotion_due (single line text): "due" = not empty
  suggestedLink: 'fldDemoSfBnvAOuzY', // suggestedRank-linked (link -> Ranks): the next rank
  suggestedText: 'fldDemoliLjHzUcff', // static_promotion_suggested (single line text): fallback next rank
  lastPromotion: 'fldDemovLBRBXUIwJ', // last_promotion_date
});
export const PROMO_STU_FIELDS = Object.freeze([...new Set([...Object.values(PROMO_STU), ...ROSTER_STUDENT_FIELDS])]);
/** Field NAMES for filterByFormula (Airtable formulas take names). */
export const PROMO_DUE_FORMULA = "AND({enrolled?}='yes', LEN({static_is_promotion_due}&'')>0)";
/** This month's promotion events (only rank promotions still in effect). `month` = YYYY-MM, server-made. */
export function monthPromotionEventsFormula(month) {
  if (!/^\d{4}-\d{2}$/.test(String(month))) throw new Error('bad month');
  return `AND(DATETIME_FORMAT({promotion_date}, 'YYYY-MM')='${month}', {promotion_event}='Promoted')`;
}

export const RANK = Object.freeze({ long: 'fldDemoVoIYXhahov', simple: 'fldDemoZmTSttMKQT' }); // long_rank_name_belt_color_first, simpleRankName

/** Current_Attendances.promoted? (checkbox): the ONE field the promotion write may send, only ever as true. */
export const PROMOTION_AWARD_FIELD = 'fldDemoMMSFXEFtED';
/** Current_Attendances.promotion_to (link -> Ranks): read only; the rank the automation will set. Never written. */
export const PROMOTION_TO_FIELD = 'fldDemoetaOoQgscq';
/** Current_Attendances.promotion_event (single select): READ ONLY (v1.10.1) to show the nomination status. Never written. */
export const PROMOTION_EVENT_FIELD = 'fldDemowqDPePRvNW';
export const PROMO_ATT_FIELDS = Object.freeze([F.date, F.student, F.detail, F.present, PROMOTION_AWARD_FIELD, PROMOTION_TO_FIELD, PROMOTION_EVENT_FIELD]);

export const EVT = Object.freeze({
  student: 'fldDemobpJdvXokPV', // student (link -> Students)
  event: 'fldDemooFaESUbWHQ', // promotion_event (single select)
  date: 'fldDemoNIpdalRHky', // promotion_date
  undoStatus: 'fldDemoXOXkLuufCo', // S7 undo_status: read only
  undoNotes: 'fldDemoWuWOuvTeLD', // v1.10.6 admin_promotion_notes: READ only (blocked reason)
});
/**
 * v1.10.7 (undo): the app NEVER writes undo_status. The ONLY undo write is
 * promoted? = false on the Current_Attendances row; N1a (wflDemoaTrrXvbwoT) / N1b (wflDemovlwsYdxUuR) do the rest.
 * undo_status (S7) and admin_promotion_notes are READ only; S5 (the event record id on the CA row) is READ only.
 */
export const PROMO_S5_FIELD = 'fldDemoUAsPCoAJwj'; // Current_Attendances.promotion_event_record_id (S5), READ only
/** READ only (v1.10.7): the automations' hand-off field and the notes the blocked reason is parsed from. The app never writes either. */
export const UNDO_STATUS_FIELD = EVT.undoStatus; // Rank_Promotion_Events.undo_status (S7)
export const UNDO_NOTES_FIELD = EVT.undoNotes; // admin_promotion_notes
export const PROMOTION_RECORDED = 'Promotion Recorded';
export const UNDO_REASONS = Object.freeze(['already undone', 'rank update never ran', 'no stored prior rank', 'rank changed since', 'no source row']);
export const SOTM_EVENT = 'Awarded Student Of Month';
export const SOTM_FORMULA = `{promotion_event}='${SOTM_EVENT}'`;
/** The ONLY fields the SOTM create may send. */
export const SOTM_CREATE_FIELDS = Object.freeze([EVT.date, EVT.student, EVT.event]);
/** Never sent by any Promotions route (rank fields + the automation trigger). Tests check every outgoing body. */
export const PROMO_NEVER_WRITE = Object.freeze([
  'fldDemogetuRgvupQ', // Rank_Promotion_Events.update_rank_automation
  'fldDemoivcdZcVacF', // promotion_from
  'fldDemoDLITcdxVwT', // promotion_to
  'fldDemomWYYShLeuN', // rank at end of day
  'fldDemowqDPePRvNW', // Current_Attendances.promotion_event (automation wflDemotaJhDTPblA)
  'fldDemoetaOoQgscq', // Current_Attendances.promotion_to
  'fldDemopebBxPIyVI', // Current_Attendances.promotion_from
  PROMO_STU.rankLink, // Students.current_rank
  PROMO_STU.due,
  PROMO_STU.suggestedLink,
  PROMO_STU.suggestedText,
  PROMO_STU.lastPromotion,
  'fldDemoDlyHcBZZkA', // attendance_code
  ...Object.values(UNDO_DUE_BEFORE_FIELDS_BY_BASE),
]);

/** The untick body: promoted? = false by field ID and nothing else. */
export function undoUntickBody() {
  return { fields: { [PROMOTION_AWARD_FIELD]: false }, typecast: false };
}
export function isUndoUntickBody(b) {
  const k = Object.keys(b?.fields || {});
  return b?.typecast === false && k.length === 1 && k[0] === PROMOTION_AWARD_FIELD && b.fields[PROMOTION_AWARD_FIELD] === false && Object.keys(b).every((x) => x === 'fields' || x === 'typecast');
}
/** May the untick be written? All of: S5 is an event record id, CA promotion_event = 'Promotion Recorded', promoted? is ticked. */
export function undoUntickCheck(fields = {}) {
  const s5 = String(fields[PROMO_S5_FIELD] ?? '').trim();
  if (!/^rec[A-Za-z0-9]{14}$/.test(s5)) return { ok: false, reason: 'no_event_record' };
  const ev = fields[PROMOTION_EVENT_FIELD];
  const name = typeof ev === 'object' && ev ? ev.name : ev;
  if (name !== PROMOTION_RECORDED) return { ok: false, reason: 'not_recorded' };
  if (fields[PROMOTION_AWARD_FIELD] !== true) return { ok: false, reason: 'not_ticked', eventId: s5 };
  return { ok: true, eventId: s5 };
}
/** undo_status + the plain reason from admin_promotion_notes ("UNDO BLOCKED <time>: <reason>"). Read only. */
export function undoReadback(rec) {
  const f = rec?.fields || {};
  const evRaw = Array.isArray(f[EVT.event]) ? f[EVT.event][0] : f[EVT.event];
  const eventStatus = (typeof evRaw === 'object' && evRaw ? evRaw.name : evRaw) || null;
  const v = Array.isArray(f[UNDO_STATUS_FIELD]) ? f[UNDO_STATUS_FIELD][0] : f[UNDO_STATUS_FIELD];
  const status = (typeof v === 'object' && v ? v.name : v) || null;
  let reason = null;
  if (status === 'Undo Blocked') {
    const line = String(f[UNDO_NOTES_FIELD] || '').split('\n').find((l) => /^UNDO BLOCKED/i.test(l.trim())) || '';
    reason = UNDO_REASONS.find((r) => line.toLowerCase().includes(r)) || null;
  }
  return { status: status ? String(status) : null, reason, eventStatus: eventStatus ? String(eventStatus) : null };
}
/** Compare stored text exactly when E2 captured S9. Legacy events must read back YES. */
export function undoDueRestored(current, before) {
  if (typeof current !== 'string') return false;
  return typeof before === 'string' && before !== '' ? current === before : /^\s*yes\b/i.test(current);
}

/** Off by default on both profiles. LIVE also requires its own automation confirmation and award privileges. */
export function promotionUndoEnabled(env = {}, profile = 'test', baseId = '') {
  if (!on(flag(env, 'MIMA_PROMOTION_UNDO')) || !coachPromotionsEnabled(env, profile)) return false;
  if (profile === 'test') return ALLOWED_TEST_BASES.includes(baseId) && flag(env, 'MIMA_BUILD_ENV') !== 'live';
  return profile === 'production' && baseId === LIVE_BASE_ID
    && on(flag(env, 'MIMA_PROMOTION_UNDO_LIVE_CONFIRMED'))
    && on(flag(env, 'MIMA_PROMOTION_WRITES'))
    && promotionWritesEnabled(env, profile, baseId);
}

/** Records created since `iso` (CREATED_TIME needs no field name). `iso` is a server-made ISO string. */
export function eventsSinceFormula(iso) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(String(iso))) throw new Error('bad since');
  return `IS_AFTER(CREATED_TIME(), DATETIME_PARSE('${iso}'))`;
}

const on = (v) => v === '1' || v === 'on' || v === 'true';
const off = (v) => v === '0' || v === 'off' || v === 'false';
const flag = (env, name) => String(env[name] ?? '').trim().toLowerCase();

/** The screen (reads). TEST: on unless MIMA_COACH_PROMOTIONS=0. Production: only with =1. */
// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function coachPromotionsEnabled(env = {}, profile = 'test') {
  return flagOn(env, 'MIMA_COACH_PROMOTIONS', profile !== 'production');
}
/**
 * The promoted? tick. TEST: on unless MIMA_PROMOTION_WRITES=0, and only against an ALLOWED_TEST_BASES base.
 * Production: only with MIMA_PROMOTION_WRITES=1, MIMA_PROMOTION_E1_CONFIRMED=1 (Airtable's double-tick guard is in) AND a
 * separate AIRTABLE_PROMOTION_PAT (different from AIRTABLE_PAT).
 */
// v1.14.18 (Gabe t387u): the flag itself defaults ON, but on LIVE it stays inert until AIRTABLE_PROMOTION_PAT (its own token)
// and MIMA_PROMOTION_E1_CONFIRMED=1 are both set; on TEST only against an ALLOWED_TEST_BASES base.
export function promotionWritesEnabled(env = {}, profile = 'test', baseId = '') {
  if (!coachPromotionsEnabled(env, profile)) return false;
  const wanted = flagOn(env, 'MIMA_PROMOTION_WRITES', profile !== 'production');
  if (profile === 'production') {
    const p = String(env.AIRTABLE_PROMOTION_PAT || '').trim();
    // The Airtable double-tick guard also requires MIMA_PROMOTION_E1_CONFIRMED=1.
    return wanted && on(flag(env, 'MIMA_PROMOTION_E1_CONFIRMED')) && !!p && p !== String(env.AIRTABLE_PAT || '').trim();
  }
  return wanted && ALLOWED_TEST_BASES.includes(baseId);
}
/** Student of the Month marks on the screen (on-device unless SOTM writes are on). TEST on unless MIMA_SOTM=0; prod =1. */
// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function sotmEnabled(env = {}, profile = 'test') {
  if (!coachPromotionsEnabled(env, profile)) return false;
  return flagOn(env, 'MIMA_SOTM', profile !== 'production');
}
/** SOTM create on Rank_Promotion_Events: TEST base only (never production in this version). TEST on unless =0. */
export function sotmWritesEnabled(env = {}, profile = 'test', baseId = '') {
  if (profile !== 'test' || !sotmEnabled(env, profile)) return false;
  return !off(flag(env, 'MIMA_SOTM_WRITES')) && ALLOWED_TEST_BASES.includes(baseId);
}
/** The write token: production needs its own AIRTABLE_PROMOTION_PAT; TEST may fall back to the TEST-only AIRTABLE_PAT. */
export function promotionWriteToken(env = {}, profile = 'test') {
  const p = String(env.AIRTABLE_PROMOTION_PAT || '').trim();
  if (p) return p;
  return profile === 'test' ? String(env.AIRTABLE_PAT || '').trim() : '';
}

const first = (v) => (Array.isArray(v) ? v[0] : v);
const text = (v) => {
  const x = first(v);
  if (x == null) return null;
  const s = (typeof x === 'object' ? x.name ?? '' : String(x)).trim();
  return s || null;
};
const link = (v) => {
  const x = first(v);
  return typeof x === 'string' && isRecId(x) ? x : null;
};

/** "NO - PROMOTED THIS MONTH (...)" etc.: the field is filled but says no. Shown, never awarded from the app. */
export function dueSaysNo(due) {
  return /^\s*no\b/i.test(String(due || ''));
}

/** YES indicates due. Legacy undo automations may still return UNDONE. */
export function dueSaysYes(due) {
  return /^\s*(?:yes|undone)\b/i.test(String(due || ''));
}
/** "NO - PROMOTED THIS MONTH (11/16/2026)" -> { promoted: true, on: '2026-11-16' | null, text: '11/16/2026' | null }. */
export function promotedFromDue(due) {
  const s = String(due || '');
  if (!/^\s*no\b/i.test(s) || !/promoted/i.test(s)) return { promoted: false, on: null, text: null };
  const m = s.match(/\(([^)]*)\)/);
  const text = m ? m[1].trim() || null : null;
  let on = null;
  if (text) {
    let x;
    if ((x = text.match(/^(\d{4})-(\d{2})-(\d{2})/))) on = `${x[1]}-${x[2]}-${x[3]}`;
    else if ((x = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) on = `${x[3]}-${x[1].padStart(2, '0')}-${x[2].padStart(2, '0')}`;
    else {
      const t = Date.parse(`${text} 12:00:00 UTC`);
      if (!Number.isNaN(t)) on = new Date(t).toISOString().slice(0, 10);
    }
  }
  return { promoted: true, on, text };
}

/** Students record -> one person on the screen. Next rank = static_promotion_suggested (text). */
export function promoPersonOf(rec) {
  const f = rec?.fields || {};
  const due = text(f[PROMO_STU.due]);
  const facts = studentFactsOf(rec);
  const name = text(f[PROMO_STU.name]) || 'Student';
  return {
    id: rec.id,
    name,
    firstName: text(f[PROMO_STU.first]) || name.split(/\s+/)[0] || null,
    rank: text(f[PROMO_STU.rankText]),
    due: due && dueSaysYes(due) ? due : null,
    /** v1.10.1: "NO - PROMOTED THIS MONTH (date)" from the due lookup. */
    alreadyPromoted: promotedFromDue(due).promoted,
    promotedOn: promotedFromDue(due).on,
    promotedText: promotedFromDue(due).text,
    nextRank: text(f[PROMO_STU.suggestedText]),
    lastPromotion: text(f[PROMO_STU.lastPromotion])?.slice(0, 10) ?? null,
    startedOn: facts.startedOn,
    presents60Any: facts.presents60Any,
  };
}

/** promotion_to must be exactly one real rank (not blank, not "NA"): a blank/NA value wipes the rank (Sept incident). */
export function promotionToCheck(value, rankNames = new Map()) {
  const ids = Array.isArray(value) ? value : value ? [value] : [];
  if (ids.length !== 1 || !isRecId(ids[0])) return { ok: false, rankId: null, rankName: null, reason: ids.length > 1 ? 'promotion_to_many' : 'promotion_to_blank' };
  const name = rankNames.get(ids[0]);
  if (!name || !String(name).trim()) return { ok: false, rankId: ids[0], rankName: null, reason: 'promotion_to_unknown' };
  if (/^\s*n\/?a\b/i.test(String(name))) return { ok: false, rankId: ids[0], rankName: String(name), reason: 'promotion_to_na' };
  if (/^\s*to be confirmed\b/i.test(String(name))) return { ok: false, rankId: ids[0], rankName: String(name), reason: 'promotion_to_tbc' };
  return { ok: true, rankId: ids[0], rankName: String(name), reason: null };
}

/** Why a row can't be ticked (null = it can). Order: the most useful reason for the coach first. */
export function rowBlockReason({ person, row, check, promotedThisMonth, today }) {
  if (row.promoted) return 'already_ticked';
  // v1.10.1: static_promotion_suggested isn't refreshed after a promotion, so promotion_to can name the rank just awarded.
  if (person && (person.alreadyPromoted || person.promotedOn)) return 'already_promoted';
  if (!person || !person.due) return 'not_due';
  if (check?.ok && person.rank && String(check.rankName).trim().toLowerCase() === String(person.rank).trim().toLowerCase()) return 'already_promoted';
  if (promotedThisMonth) return 'promoted_this_month';
  if (row.date !== today) return 'not_today';
  if (!check.ok) return check.reason || 'promotion_to_blank';
  if (!row.present) return 'not_present';
  return null;
}

/** Ranks record -> display name (long name, else simple). */
export function rankNameOf(rec) {
  const f = rec?.fields || {};
  return text(f[RANK.long]) || text(f[RANK.simple]);
}

/** The promotion PATCH body. Exactly one field, exactly true. */
export function promotionAwardBody() {
  return { fields: { [PROMOTION_AWARD_FIELD]: true }, typecast: false, returnFieldsByFieldId: true };
}
export function isPromotionAwardBody(body) {
  const keys = Object.keys(body?.fields || {});
  return keys.length === 1 && keys[0] === PROMOTION_AWARD_FIELD && body.fields[PROMOTION_AWARD_FIELD] === true && body.typecast === false;
}

/** The SOTM create body. Exactly the three allowlisted fields. */
export function sotmCreateBody(studentId, date) {
  if (!isRecId(studentId) || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('bad sotm');
  return { fields: { [EVT.date]: date, [EVT.student]: [studentId], [EVT.event]: SOTM_EVENT }, typecast: false, returnFieldsByFieldId: true };
}
export function isSotmCreateBody(body) {
  const f = body?.fields || {};
  const keys = Object.keys(f);
  return (
    body?.typecast === false &&
    keys.length === SOTM_CREATE_FIELDS.length &&
    keys.every((k) => SOTM_CREATE_FIELDS.includes(k)) &&
    f[EVT.event] === SOTM_EVENT &&
    Array.isArray(f[EVT.student]) &&
    f[EVT.student].length === 1 &&
    isRecId(f[EVT.student][0]) &&
    /^\d{4}-\d{2}-\d{2}$/.test(String(f[EVT.date]))
  );
}

/** Rank_Promotion_Events record -> past SOTM award (read only). */
export function sotmEventOf(rec) {
  const f = rec?.fields || {};
  const sid = link(f[EVT.student]);
  const date = text(f[EVT.date])?.slice(0, 10) ?? null;
  return sid ? { id: rec.id, studentId: sid, date } : null;
}

// Job M deliberately bypasses flagOn: this rollout must never inherit "finished features on".
export function promoPracticeEnabled(env = {}) {
  const value = String(env.MIMA_PROMO_PRACTICE ?? '').trim();
  if (value === '0') return false;
  if (value === '1') return true;
  return env.AIRTABLE_PROFILE === 'test';
}

/** Server counterpart of the existing placeholder student rule, also rejecting nameless SOTM events. */
export function realPromotionStudent(studentId, name, detail = '') {
  return !!studentId && studentId !== 'recDemoADzdQshCgM' && !!String(name ?? '').trim()
    && !/^(student|unknown|unnamed|placeholder|Ω[.\s]*placeholder student)$/i.test(String(name).trim())
    && !/placeholder|deprecated/i.test(String(detail ?? ''));
}

/** Wrap the board response in secure.mjs; identity when OFF (including old counts and copy). */
export function promotionExperienceBoard(board, env = {}, practiceAllowed = false) {
  if (!(typeof env === 'boolean' ? env : promoPracticeEnabled(env))) return board;
  const people = Object.fromEntries(Object.entries(board.people).filter(([id, p]) => realPromotionStudent(id, p.name)));
  return { ...board, promoPractice: true, promoPracticeAllowed: !!practiceAllowed, people,
    due: board.due.filter((id) => !!people[id]),
    promotedThisMonth: board.promotedThisMonth?.filter((id) => !!people[id]) ?? null,
    rows: board.rows.filter((r) => realPromotionStudent(r.studentId, r.name, r.detail) && (!board.people[r.studentId] || !!people[r.studentId])),
    pastSotm: board.pastSotm.filter((e) => realPromotionStudent(e.studentId, e.name)),
  };
}

/** Exact elapsed-time rule. Server callers must derive isAdmin from the authenticated actor, never the body. */
export function promotionUndoAccess(recordedAt, isAdmin, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(String(recordedAt ?? ''))) return !!isAdmin;
  const age = now - Date.parse(recordedAt);
  if (!Number.isFinite(age) || age < 0) return false;
  return age <= 24 * 60 * 60 * 1000 || !!isAdmin;
}
