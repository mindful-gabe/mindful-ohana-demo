// Name helpers: initials, short display names, and the add-student prefill rules
//.

export function initials(name: string): string {
  // v1.7.8: drop bracketed nicknames / codes ("Kanou Long (B2S)" -> "KL", not "K(") and non-letters.
  const words = name
    .replace(/^\s*coach\s+/i, '')
    .replace(/\([^)]*\)?/g, ' ')
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}]/gu, ''))
    .filter(Boolean);
  if (words.length === 0) return '?';
  const first = words[0][0] ?? '';
  const last = words.length > 1 ? words[words.length - 1][0] ?? '' : '';
  return (first + last).toUpperCase();
}

/** "Sarah M." */
export function shortName(first: string, last?: string | null): string {
  const l = (last ?? '').trim();
  return l ? `${first} ${l[0].toUpperCase()}.` : first;
}

function tidyWord(w: string): string {
  // Only fix all-lowercase typing ("sarah" → "Sarah"); keep deliberate casing (Silverwood, de la Cruz).
  if (w === w.toLowerCase() && w.length > 0) return w[0].toUpperCase() + w.slice(1);
  return w;
}

/**
 * Prefill from the search text. One word → first name. Two or more words →
 * first name + the maximal last name (everything after the first word).
 */
export function prefillFromSearch(q: string): { first: string; last: string } {
  const words = q.trim().split(/\s+/).filter(Boolean).map(tidyWord);
  if (words.length === 0) return { first: '', last: '' };
  return { first: words[0], last: words.slice(1).join(' ') };
}

export function displayQuery(q: string): string {
  return q.trim().split(/\s+/).filter(Boolean).map(tidyWord).join(' ');
}

export interface NewStudentNameInput {
  first: string;
  last: string;
  childNameUnknown: boolean;
  guardianName: string;
}

export interface ResolvedNewStudentName {
  first: string;
  last: string;
  full: string;
  /** True when the last name was borrowed from the guardian (still flagged for admin review). */
  provisionalLastName: boolean;
}

/**
 * Last-name SOP: store the maximal last name the coach provides; do not shorten it.
 * Unknown child name → "Child of [guardian name]".
 * First name only → use the guardian's last name as a provisional last name, if known.
 */
export function resolveNewStudentName(input: NewStudentNameInput): ResolvedNewStudentName {
  const guardian = input.guardianName.trim().replace(/\s+/g, ' ');
  if (input.childNameUnknown || !input.first.trim()) {
    const full = guardian ? `Child of ${guardian}` : 'Child of unknown guardian';
    return { first: '', last: '', full, provisionalLastName: false };
  }
  const first = input.first.trim().replace(/\s+/g, ' ');
  let last = input.last.trim().replace(/\s+/g, ' ');
  let provisional = false;
  if (!last) {
    const gWords = guardian.split(' ').filter(Boolean);
    if (gWords.length >= 2) {
      last = gWords.slice(1).join(' ');
      provisional = true;
    }
  }
  return { first, last, full: last ? `${first} ${last}` : first, provisionalLastName: provisional };
}

/** Light US phone formatting for display: (808) 555-0123. */
export function formatPhone(raw: string | null | undefined): string {
  if (!raw) return '';
  const d = raw.replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  if (ten.length === 10) return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
  return raw;
}

/** E.164 for deep links: +18085550123. Returns null when it can't be made sane. */
export function toE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = raw.replace(/\D/g, '');
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith('1')) return `+${d}`;
  if (raw.trim().startsWith('+') && d.length >= 8) return `+${d}`;
  return null;
}

/**
 * v1.7.4: age from Current_Attendances.age_lookup / Students.age_calculated, whose formula gives
 * "7yrs" (or the literal "NaNyrs" when there is no DOB). "7yrs" -> "7"; anything else -> null.
 */
export function parseAge(raw: unknown): string | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  const m = /^\s*(\d{1,3})\s*yrs\s*$/.exec(v == null ? '' : String(v));
  return m ? String(Number(m[1])) : null;
}

/** "Finn Rowan, 7yo" when the age is known, otherwise just the name (no comma, no "NaN", no "yo"). */
export function nameWithAge(name: string, age: string | null | undefined): string {
  const a = age == null ? '' : String(age).trim();
  return /^\d{1,3}$/.test(a) && isPlausibleAge(Number(a)) ? `${name}, ${Number(a)}yo` : name;
}

/**
 * v1.14.55 (Gabe 23 Nov 2026): a mistyped birthday gave "126 yo" and "60 yo" chips. Ages outside 1-59 are treated as a
 * probable DOB typo: the roster shows no age, and Office shows "age?" so someone fixes the birthday. Display only.
 */
export const MAX_PLAUSIBLE_AGE = 59;
export function isPlausibleAge(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= MAX_PLAUSIBLE_AGE;
}

/**
 * Gabe 23 Nov 2026: the age chip ("7 yo") only when the birthday is known. The Airtable formula gives "NaNyrs" with no
 * birthday, which showed as "NaN yo" on the Do today cards. Accepts "7yrs", "7" or 7; anything else -> null (no chip).
 */
export function ageChipText(age: unknown): string | null {
  const a = age == null ? '' : String(age).trim();
  const m = /^(\d{1,3})\s*(?:yrs?|yo)?$/i.exec(a);
  if (!m) return null;
  const n = Number(m[1]);
  return isPlausibleAge(n) ? `${n} yo` : 'age?';
}

/**
 * CALAHR E (23 Nov 2026): Do today shows names in Title Case. "OWEN FIELD-CLOVER" -> "Owen Field-Clover",
 * "sarah lee" -> "Sarah Lee". Mixed-case names keep their casing (McFarland, de Cairn, JC) except a single
 * shouted word of 4+ letters ("Sarah JONES" -> "Sarah Jones"). Extra spaces are collapsed. Display only.
 */
export function displayPersonName(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim();
  if (!/\p{L}/u.test(clean)) return clean;
  const title = (w: string) => w.toLowerCase().replace(/(^|[-'’(])(\p{L})/gu, (_m, p: string, c: string) => p + c.toUpperCase());
  const allUpper = clean === clean.toUpperCase();
  const allLower = clean === clean.toLowerCase();
  if (allUpper || allLower) return clean.split(' ').map(title).join(' ');
  return clean
    .split(' ')
    .map((w) => {
      const letters = w.replace(/[^\p{L}]/gu, '');
      return letters.length >= 4 && letters === letters.toUpperCase() ? title(w) : w;
    })
    .join(' ');
}

/**
 * v1.14.47 (CALAHR round 2, item 5): a lead's name as Office shows it. Old imported leads carry junk from the ad / form tools
 * ("Kai unknown_last_name_4821", "Back_To_School_Meta_Lead", "B2S", "child_of_Jane", "(created 3/2/21)"). Display only; the
 * Airtable record is untouched. Underscored tokens and the B2S tag are dropped, "(created …)" is cut, the rest is title-cased
 * (displayPersonName), and an empty result reads "Lead (no name)".
 */
export const NO_NAME_LEAD = 'Lead (no name)';
// v1.14.49 (follow-up to CALAHR round 2, item 5): more placeholders seen on TEST: camelCase "unknownFirstName", "FB-Lead",
// "Child", "Unknown", and relation / age prefixes ("Daughter 12 Year Old …", "son of …", "7yo …"). A comma list of siblings
// ("Zephyr, Aurora Walsh") is left as it is.
const PLACEHOLDER_WORD = /^(?:unknown\p{L}*|fb-?lead|child|kid|tbd|n\/a|na|none|null|lead)$/iu;
const RELATION_PREFIX = /^(?:(?:daughter|son|child|kid|grandson|granddaughter|niece|nephew)(?:\s+of)?\s+|(?:\d{1,2})\s*(?:-?\s*(?:years?|yrs?|y)\s*-?\s*old|yo)\b\s*)/iu;
export function displayLeadName(name: string | null | undefined, parentName?: string | null): string {
  let s = String(name ?? '');
  s = s.replace(/\(\s*created\b[^)]*\)?/gi, ' ');
  s = s
    .split(/\s+/)
    .filter((w) => w && !w.includes('_') && !/^b2s$/i.test(w.replace(/[^\p{L}\p{N}]/gu, '')))
    .join(' ');
  // Relation and age prefixes, repeatedly ("Daughter 12 Year Old McIntyre" -> "McIntyre").
  for (let i = 0; i < 4; i++) {
    const next = s.trim().replace(RELATION_PREFIX, '');
    if (next === s.trim()) break;
    s = next;
  }
  s = s
    .split(/\s+/)
    .filter((w) => w && !PLACEHOLDER_WORD.test(w.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')))
    .join(' ');
  s = s.replace(/^[\s\-–—,:;./|]+|[\s\-–—,:;/|]+$/g, '').replace(/\s+/g, ' ').trim();
  const title = (w: string) => w.toLowerCase().replace(/(^|[-'’(])(\p{L})/gu, (_m, p: string, c: string) => p + c.toUpperCase());
  const words = (t: string) => t.split(' ').map((w) => (w === w.toLowerCase() || w === w.toUpperCase() ? title(w) : w)).join(' ');
  if (!/\p{L}/u.test(s)) {
    const parent = String(parentName ?? '').replace(/\s+/g, ' ').trim();
    return /\p{L}/u.test(parent) ? `${NO_NAME_LEAD} · parent ${words(parent)}` : NO_NAME_LEAD;
  }
  return words(s);
}
