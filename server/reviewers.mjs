import { signaturePatterns, studioVoice } from './voice.mjs';
// v1.9.0: end-of-day review of proposed family texts.
// Each reviewer signs in with a PERSONAL PIN (not the shared studio passcode or coach PIN). Every text sent from the
// review is signed with the reviewer's name and role, and logged (reviewer, edits, time, Quo result).
//
// Who can review: MIMA_REVIEWERS (optional) "key:Title:First,key:Title:First" — default Gabe (Head Coach), Milo (Coach),
// Thea (Assistant Coach). A reviewer is ON only when their PIN hash env is set: MIMA_REVIEWER_<KEY>_PIN_HASH
// (scrypt, same format as MIMA_COACH_PIN_HASH). PINs are never logged.

export const DEFAULT_REVIEWERS = Object.freeze([
  Object.freeze({ key: 'gabe', title: 'Head Coach', first: 'Gabe' }),
  Object.freeze({ key: 'milo', title: 'Coach', first: 'Milo' }),
  Object.freeze({ key: 'thea', title: 'Assistant Coach', first: 'Thea' }),
]);

export const reviewerPinEnv = (key) => `MIMA_REVIEWER_${String(key).toUpperCase().replace(/[^A-Z0-9]/g, '_')}_PIN_HASH`;

/** "gabe:Head Coach:Gabe,milo:Coach:Milo" -> reviewer list (bad entries dropped). */
export function parseReviewerList(v) {
  if (!v || !String(v).trim()) return DEFAULT_REVIEWERS;
  const out = [];
  for (const part of String(v).split(',')) {
    const [key, title, first] = part.split(':').map((s) => (s || '').trim());
    if (!/^[a-z][a-z0-9_]{1,20}$/.test(key || '') || !title || !first || title.length > 30 || first.length > 30) continue;
    if (!out.some((r) => r.key === key)) out.push(Object.freeze({ key, title, first }));
  }
  return Object.freeze(out);
}

/** "Head Coach Gabe", "Coach Milo", "Assistant Coach Thea". */
export function reviewerLabel(r) {
  return `${r.title} ${r.first}`.trim();
}
export const isHeadCoach = (r) => /head\s*coach/i.test(r?.title || '');
/**
 * v1.14.66 (Gemini 1.14.65 HIGH): the name a family sees in the sign-off. Head coach = "Coach Gabe"; staff whose saved title is
 * "Office" (or "Admin") sign with their first name only ("Aloha, Renee (drafted with some AI help)"): parents never see "Office".
 */
export function signatureName(r) {
  if (isHeadCoach(r)) return `Coach ${r.first}`;
  if (/^(office|admin)$/i.test(String(r?.title || '').trim())) return String(r.first || '').trim();
  return reviewerLabel(r);
}

/** Platform phase 3: from the studio voice (server/voice.mjs); MiMA = "- Mindful Martial Arts Team". */
export const TEAM_SIGNATURE = studioVoice().teamSignature;

/**
 * The exact words that go out. Every text gets the reviewer's accountability signature:
 *   "... - Mindful Martial Arts Team (message reviewed by Coach Milo for accuracy)"
 * replacing a plain "- Mindful Martial Arts team" sign-off (never doubled). The head coach's personal post-trial notes
 * (end "-Coach Gabe") keep his sign-off when he reviews; another reviewer adds "(sent by Coach Milo for Coach Gabe)".
 * Idempotent: signing an already-signed text returns it unchanged. `voice` = the studio's (default MiMA).
 */
export function signReviewedText(text, reviewer, voice = studioVoice(), kind = null, handEdited = false) {
  const t = String(text ?? '').trim();
  // v1.14.62: the sign-off names the coach the way Gabe's SOP does: "Coach Gabe (drafted with AI help)".
  const label = signatureName(reviewer);
  const pat = signaturePatterns(voice);
  // v1.14: absence check-ins end "Aloha, Mindful Martial Arts Team (message reviewed by Coach Milo for accuracy)".
  // v1.14.65: a text the coach rewrote by hand signs without the AI note ("Aloha, Coach Milo").
  const tpl = handEdited && voice.handEditedSignatureTemplate ? voice.handEditedSignatureTemplate
    : kind === 'absence-checkin' && voice.absenceSignatureTemplate ? voice.absenceSignatureTemplate : voice.reviewedSignatureTemplate;
  const sig = tpl.replace('{reviewer}', label);
  if (t.endsWith(sig)) return t;
  // A bare personal sign-off ("-Coach Gabe") or any older signature is replaced: no name ever stands alone without the AI note.
  let stripped = t.replace(pat.aiSigned, '').replace(pat.oldReviewed, '').replace(pat.personalHead, '').replace(pat.teamTail, '');
  if (pat.oldAbsence) stripped = stripped.replace(pat.oldAbsence, '');
  stripped = stripped.replace(/\s*\(sent by [^)]{1,60} for [^)]{1,40}\)\s*$/i, '').trimEnd();
  return `${stripped}\n${sig}`;
}

/** Last 4 digits only, for logs and the audit view. */
export const maskPhone = (to) => (to ? `***${String(to).slice(-4)}` : null);
