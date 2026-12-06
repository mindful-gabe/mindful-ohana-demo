// t282u (Gabe 18 Nov 2026, 7:18 PM HST): "Find the booked student" on a placeholder-linked booking card (Coach mode).
// The Zapier Booking Processor matches narrowly and automatically; when it can't, the row is linked to the
// Ω.PLACEHOLDER STUDENT and the booked child's name is in Current_Attendances.student_name_as_text_field
// (fldDemoQcwuFVMfVf). This is the manual fallback: the iPad shows a ranked list of existing students, closest first,
// and the coach taps one to link it.
//   GET  /api/placeholder-resolve?rowId=rec…  -> { enabled, booked, guardianPhoneEnds, candidates[] }  (READ only)
//   POST /api/placeholder-resolve {rowId, studentId, confirmDuplicate?} -> relinks ONLY that row's student_linked
//        (fldDemoNGvSZjUkeG). Flag MIMA_PLACEHOLDER_RESOLVE: TEST on unless =0; production only with =1 (OFF on LIVE
//        by default). The write is limited to the student link.
// Ranking (strongest first): guardian phone/email match > exact first+last > first-name prefix/nickname (4+ letters)
// with the same last name > close spelling > same last name > sibling (shares a guardian with a strong match).
import { flagOn } from './flagDefaults.mjs';
import { prettifySimpleName, splitPersonName } from './mapping.mjs';

// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function placeholderResolveEnabled(env = {}, profile = 'test') {
  return flagOn(env, 'MIMA_PLACEHOLDER_RESOLVE', profile !== 'production');
}

const EMAIL_G = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_G = /\+?1?[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g;
const digits = (s) => String(s ?? '').replace(/\D/g, '');

/** Every phone (last 10 digits) and email in the booking text and the row's notes. */
export function contactsIn(...texts) {
  const phones = new Set();
  const emails = new Set();
  for (const t of texts) {
    const s = String(t ?? '');
    for (const m of s.match(EMAIL_G) || []) emails.add(m.toLowerCase());
    for (const m of s.replace(EMAIL_G, ' ').match(PHONE_G) || []) {
      const d = digits(m).slice(-10);
      if (d.length === 10) phones.add(d);
    }
  }
  return { phones: [...phones], emails: [...emails] };
}

/** Lower case, no accents / ʻokina / punctuation, single spaces. */
export function fold(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’‘ʻ`'".]/g, '')
    .replace(/[^a-z\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The child name(s) in the booking text: "Juniper Lucas" -> [{first:'juniper', last:'lucas'}];
 * "Iko (gi), Rose (gi), Zephyr (gi)" -> three first names; "Tucker, Mom is …" -> Tucker. Phones/emails/notes dropped.
 */
export function bookedNames(text) {
  let s = String(text ?? '').replace(EMAIL_G, ' ').replace(PHONE_G, ' ');
  if (/placeholder/i.test(s)) return [];
  s = s.replace(/\([^)]*\)/g, ' ').replace(/;.*$/, ' ');
  const parts = s.split(/,|&|\/|\band\b|\+/i).map((p) => p.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) {
    if (/\b(mom|mother|dad|father|parent|guardian|grandma|grandpa|aunt|uncle|is|present|why|regular|trial|drop)\b/i.test(p) && out.length) continue;
    const words = fold(p).split(' ').filter((w) => w.length >= 2 && !/^(mom|mother|dad|father|is|gi|nogi|present|why|regular|trial)$/.test(w));
    if (!words.length) continue;
    const { first, last } = splitPersonName(words.slice(0, 3).join(' '));
    out.push({ first: fold(first), last: fold(last) });
    if (out.length >= 4) break;
  }
  // "Ivo, Rio" with one last name at the end ("Ivo, Rio Kahale") -> share it
  const shared = out.length > 1 ? out[out.length - 1].last : '';
  return out.map((n) => ({ first: n.first, last: n.last || shared, display: [n.first, n.last || shared].filter(Boolean).join(' ') }));
}

export function lev(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

const commonPrefix = (a, b) => {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
};

/** A few common nickname pairs (both directions). Prefixes like June/Juniper are caught by the prefix rule. */
const NICKS = [
  ['william', 'will', 'liam', 'billy', 'bill'], ['robert', 'rob', 'bobby', 'bob'], ['elizabeth', 'eliza', 'liz', 'lizzie', 'beth', 'ellie'],
  ['alexander', 'alex', 'xander', 'zander'], ['alexandra', 'alex', 'lexi', 'lexie', 'sasha'], ['benjamin', 'ben', 'benny'],
  ['nicholas', 'nick', 'nico', 'nicky'], ['christopher', 'chris', 'topher'], ['katherine', 'kate', 'katie', 'kat'], ['catherine', 'cate', 'cat', 'katie'],
  ['matthew', 'matt', 'matty'], ['jonathan', 'jon', 'jonny'], ['joseph', 'joe', 'joey'], ['samuel', 'sam', 'sammy'], ['samantha', 'sam', 'sammy'],
  ['daniel', 'dan', 'danny'], ['michael', 'mike', 'mikey'], ['james', 'jimmy', 'jamie'], ['margaret', 'maggie', 'meg'], ['isabella', 'bella', 'izzy', 'isa'],
  ['gabriel', 'gabe'], ['theodore', 'theo', 'teddy'], ['abigail', 'abby'], ['olivia', 'liv', 'livvy'], ['zachary', 'zach', 'zack'], ['anthony', 'tony'],
  ['robin', 'leo'], ['briar', 'kana'], ['keikilani', 'keiki'], ['olin', 'wika'],
];
const nickOf = new Map();
for (const g of NICKS) for (const a of g) nickOf.set(a, new Set([...(nickOf.get(a) || []), ...g.filter((x) => x !== a)]));

const cap = (s) => String(s || '').replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase());

/** How well one booked name matches one student's first/last. Returns { score, reason } (score 0 = no match). */
export function nameScore(b, sf, sl) {
  const bf = b.first;
  const bl = b.last;
  if (!bf || !sf) return { score: 0, reason: '' };
  const lastSame = !!bl && !!sl && (bl === sl || sl.split(/[\s-]/).includes(bl) || bl.split(/[\s-]/).includes(sl));
  if (bl && lastSame && bf === sf) return { score: 90, reason: 'Same first and last name' };
  if (lastSame && commonPrefix(bf, sf) >= 4 && (bf.startsWith(sf) || sf.startsWith(bf))) {
    const [short, long] = bf.length <= sf.length ? [bf, sf] : [sf, bf];
    return { score: 78, reason: `“${cap(short)}” is the start of “${cap(long)}”, same last name` };
  }
  if (lastSame && nickOf.get(bf)?.has(sf)) return { score: 75, reason: `“${cap(sf)}” is a nickname for “${cap(bf)}”, same last name` };
  if (lastSame) {
    const d = lev(bf, sf);
    if (d <= 2 && Math.max(bf.length, sf.length) >= 3) return { score: 62 - d * 6, reason: `Same last name, first name spelled close (${d} letter${d === 1 ? '' : 's'} different)` };
  }
  if (bl) {
    const d = lev(`${bf} ${bl}`, `${sf} ${sl}`);
    if (d <= 3) return { score: 55 - d * 7, reason: `Close spelling of “${cap(bf)} ${cap(bl)}” (${d} letter${d === 1 ? '' : 's'} different)` };
    if (lastSame) return { score: 22, reason: 'Same last name' };
    if (bf === sf) return { score: 24, reason: 'Same first name, different last name' };
    if (commonPrefix(bf, sf) >= 4) return { score: 20, reason: `First name starts the same (“${cap(bf.slice(0, commonPrefix(bf, sf)))}…”), different last name` };
    return { score: 0, reason: '' };
  }
  // the booking has only a first name
  if (bf === sf) return { score: 50, reason: 'Same first name (the booking has no last name)' };
  if (commonPrefix(bf, sf) >= 4 && (bf.startsWith(sf) || sf.startsWith(bf))) return { score: 38, reason: `“${cap(bf)}” / “${cap(sf)}”: same first 4+ letters (no last name booked)` };
  if (nickOf.get(bf)?.has(sf)) return { score: 36, reason: `“${cap(sf)}” is a nickname for “${cap(bf)}” (no last name booked)` };
  const d = lev(bf, sf);
  if (d === 1 && bf.length >= 4) return { score: 30, reason: `First name spelled close (1 letter different, no last name booked)` };
  return { score: 0, reason: '' };
}

/**
 * Rank students for a booking.
 * @param {{first:string,last:string,display:string}[]} names booked child names
 * @param {{id,first,last,name,rank,klass,guardianIds:string[],active:boolean}[]} students
 * @param {{byStudent: Map<string,{kind:'phone'|'email', ends?:string}>}} contact students linked to a guardian whose phone/email is on the booking
 */
export function rankCandidates(names, students, contact = { byStudent: new Map() }, { limit = 8 } = {}) {
  const scored = [];
  for (const s of students) {
    const sf = fold(s.first || String(s.name || '').split(' ')[0]);
    const sl = fold(s.last || String(s.name || '').split(' ').slice(1).join(' '));
    let best = { score: 0, reason: '' };
    for (const b of names) {
      const r = nameScore(b, sf, sl);
      if (r.score > best.score) best = names.length > 1 && r.score ? { ...r, reason: `${r.reason} (booked: ${cap(b.display)})` } : r;
    }
    const reasons = [];
    let score = best.score;
    const c = contact.byStudent.get(s.id);
    if (c) {
      score += 100;
      reasons.push(c.kind === 'phone' ? `Guardian phone matches the booking${c.ends ? ` (…${c.ends})` : ''}` : 'Guardian email matches the booking');
    }
    if (best.reason) reasons.push(best.reason);
    scored.push({ s, score, reasons });
  }
  // siblings: shares a guardian with a strong match (score >= 70) and isn't one itself
  const strong = scored.filter((x) => x.score >= 70);
  for (const x of scored) {
    if (x.score >= 70) continue;
    const sib = strong.find((y) => y.s.id !== x.s.id && y.s.guardianIds?.some((g) => x.s.guardianIds?.includes(g)));
    if (sib) {
      x.score += 25;
      x.reasons.push(`Sibling of ${sib.s.name} (same guardian)`);
    }
  }
  return scored
    .filter((x) => x.score >= 20)
    .sort((a, b) => b.score - a.score || Number(b.s.active) - Number(a.s.active) || String(a.s.name).localeCompare(String(b.s.name)))
    .slice(0, limit)
    .map((x) => ({
      id: x.s.id,
      name: x.s.name,
      belt: x.s.rank || null,
      className: x.s.klass || null,
      guardianIds: x.s.guardianIds || [],
      active: !!x.s.active,
      score: x.score,
      strength: x.score >= 100 ? 'strong' : x.score >= 60 ? 'likely' : 'possible',
      reasons: x.reasons,
    }));
}

const flat = (v) => (v == null ? '' : Array.isArray(v) ? v.map(flat).filter(Boolean).join(', ') : typeof v === 'object' ? String(v.name ?? v.id ?? '') : String(v));

/** Students record -> the ranking shape (server only; guardian IDs never leave the server). */
export function studentForMatch(rec, SF, GUARDIAN_LINKS, isActive) {
  const f = rec.fields || {};
  const first = flat(f[SF.first]).trim();
  const last = flat(f[SF.last]).trim();
  const name = flat(f[SF.name]).trim() || [first, last].filter(Boolean).join(' ') || 'Student';
  const rank = flat(f[SF.rank]).split(/[|\n]/)[0].trim();
  const klass = prettifySimpleName(flat(f[SF.classes]).split(/[|,]/)[0].trim()) || '';
  const guardianIds = GUARDIAN_LINKS.flatMap((k) => (Array.isArray(f[k]) ? f[k].map((x) => (typeof x === 'object' && x ? x.id : x)) : [])).filter(Boolean);
  return { id: rec.id, first, last, name, rank, klass, guardianIds, active: isActive(rec) };
}
