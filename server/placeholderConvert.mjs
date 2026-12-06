// v1.11.3: "New student from this booking" on a Current_Attendances card
// that is linked to the Ω.PLACEHOLDER STUDENT (the Zapier booking zap never creates students). Coach mode only.
//   GET  /api/placeholder-convert?rowId=rec…   -> { enabled, prefill, studentMatches, guardianMatches } (READ only)
//   POST /api/placeholder-convert              -> ONE Students create (first, last, notes, guardian_1 if chosen) +
//                                                 relink of that ONE row's student_linked. Never attendance_code / present_yes_no.
// Flag MIMA_PLACEHOLDER_CONVERT: TEST on unless =0; production only with =1 (default OFF: LIVE shows a greyed "Coming soon").
import { flagOn } from './flagDefaults.mjs';
import { cleanName, formatUsPhone, isRecId, PayloadError, NEW_STUDENT, GUARDIAN_LINKS, NEW_GUARDIAN, splitPersonName } from './mapping.mjs';

export const PLACEHOLDER_STUDENT_ID = 'recDemoADzdQshCgM';
export const GUARDIAN_EMAIL_FIELD = NEW_GUARDIAN.email;
/** Students.guardian_1 */
export const GUARDIAN_1 = GUARDIAN_LINKS[0];
export const CONVERT_NOTES_FIELD = NEW_STUDENT.notes;

// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function placeholderConvertEnabled(env = {}, profile = 'test') {
  return flagOn(env, 'MIMA_PLACEHOLDER_CONVERT', profile !== 'production');
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_RE = /\+?1?[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;
const tidy = (v) => (v && v === v.toLowerCase() ? v.replace(/(^|[\s'’-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : v);
const safeName = (s, max) => {
  try {
    return cleanName(s, max);
  } catch {
    return '';
  }
};

/**
 * "Nico Ashby (Mom is Carla Fernández, 808-555-0104, carla@example.com)" -> names, guardian name, phone, email.
 * Only a pre-fill: the coach reviews every field before anything is saved.
 */
export function parseBooking(text) {
  const raw = String(text ?? '').trim();
  const open = raw.indexOf('(');
  const namePart = (open >= 0 ? raw.slice(0, open) : raw).replace(PHONE_RE, '').replace(EMAIL_RE, '').trim();
  const rest = open >= 0 ? raw.slice(open + 1).replace(/\)\s*$/, '') : '';
  const email = (EMAIL_RE.exec(raw) || [])[0] || '';
  const phoneM = PHONE_RE.exec(rest || raw.slice(namePart.length));
  const phone = phoneM ? formatUsPhone(phoneM[0]) || '' : '';
  let g = rest.replace(EMAIL_RE, '').replace(PHONE_RE, '').replace(/\b(mom|mother|dad|father|parent|guardian|grandma|grandpa|aunt|uncle)\b\s*(is|:|-)?/gi, '').replace(/[(),;]/g, ' ').replace(/\s+/g, ' ').trim();
  const kid = splitPersonName(namePart);
  return {
    firstName: safeName(tidy(kid.first), 40),
    lastName: safeName(tidy(kid.last), 60),
    guardianName: safeName(tidy(g), 60),
    guardianPhone: phone,
    guardianEmail: email.toLowerCase(),
  };
}

const digits = (s) => String(s ?? '').replace(/\D/g, '');
/** Formula for guardians that share the phone (last 10 digits), the email, or (name) the last name. Values are sanitized first. */
export function guardianMatchFormula({ phone, email, lastName }) {
  const parts = [];
  const d = digits(phone).slice(-10);
  if (d.length === 10) parts.push(`FIND("${d}", REGEX_REPLACE({${NEW_GUARDIAN.phone}}&"", "[^0-9]", ""))`);
  const e = String(email || '').trim().toLowerCase();
  if (EMAIL_RE.test(e) && /^[a-z0-9._%+@-]+\.[a-z]{2,}$/.test(e)) parts.push(`LOWER({${GUARDIAN_EMAIL_FIELD}}&"")="${e}"`);
  const l = String(lastName || '').trim().toLowerCase();
  if (l && /^[\p{L}\p{M} .'’-]+$/u.test(l) && !/["\\]/.test(l)) parts.push(`FIND("${l}", LOWER({${NEW_GUARDIAN.last}}&""))`);
  return parts.length ? `OR(${parts.join(', ')})` : null;
}

export function guardianToPick(rec, want = {}) {
  const f = rec.fields || {};
  const t = (v) => (typeof v === 'string' ? v.trim() : '');
  const name = [t(f[NEW_GUARDIAN.first]), t(f[NEW_GUARDIAN.last])].filter(Boolean).join(' ') || 'Guardian';
  const phone = t(f[NEW_GUARDIAN.phone]);
  const email = t(f[GUARDIAN_EMAIL_FIELD]).toLowerCase();
  const phoneHit = !!want.phone && digits(phone).slice(-10) === digits(want.phone).slice(-10) && digits(phone).length >= 10;
  const emailHit = !!want.email && email === String(want.email).toLowerCase();
  // The guardian's phone / email are shown only as a short "ends in 4107" hint so a coach can tell two Carlas apart.
  return { id: rec.id, name, phoneEnds: digits(phone).slice(-4) || null, hasEmail: !!email, match: phoneHit ? 'phone' : emailHit ? 'email' : 'name' };
}

/**
 * Validate the POST body: exactly { rowId, firstName, lastName, guardianId?, confirmNew? }.
 * Returns { rowId, displayName, student: <Students create fields>, guardianId, confirmNew }.
 */
export function convertToParts(body, todayHst) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PayloadError('bad_request', 'Body must be a JSON object.');
  const allowed = ['confirmNew', 'firstName', 'guardianId', 'lastName', 'rowId'];
  for (const k of Object.keys(body)) if (!allowed.includes(k)) throw new PayloadError('field_not_allowed', k);
  if (!isRecId(body.rowId)) throw new PayloadError('bad_request', 'Bad rowId.');
  if (body.guardianId != null && !isRecId(body.guardianId)) throw new PayloadError('bad_request', 'Bad guardianId.');
  if ('confirmNew' in body && typeof body.confirmNew !== 'boolean') throw new PayloadError('bad_request', 'confirmNew must be true or false.');
  const first = tidy(cleanName(body.firstName, 40));
  const last = tidy(cleanName(body.lastName, 60));
  if (!first) throw new PayloadError('bad_request', "Enter the student's first name.");
  if (!last) throw new PayloadError('bad_request', "Enter the student's last name.");
  const [y, m, d] = String(todayHst || '').split('-');
  const note = `Created from an iPad booking row on ${Number(m)}/${Number(d)}/${String(y).slice(2)} (was on the placeholder student), needs admin review.`;
  const student = { [NEW_STUDENT.first]: first, [NEW_STUDENT.last]: last, [NEW_STUDENT.notes]: note };
  if (body.guardianId) student[GUARDIAN_1] = [body.guardianId];
  return { rowId: body.rowId, displayName: `${first} ${last}`, student, guardianId: body.guardianId ?? null, confirmNew: body.confirmNew === true };
}

/** The booking text without phone numbers or emails (what the card may show). */
export const stripPhonesEmails = (t) => String(t ?? '').replace(EMAIL_RE, '').replace(PHONE_RE, '').replace(/(,\s*)+\)/g, ")").replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').replace(/\s+([,)])/g, '$1').trim().replace(/,$/, '');
