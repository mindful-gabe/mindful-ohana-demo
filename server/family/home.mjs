// Mindful Ohana v1.1: the family home "This week" plan and "How we reach you", behind FAMILY_FLAG_FAMILY_HOME.
// Pure functions over data the family can already see (their own children, and requests only when FAMILY_FLAG_REQUESTS is on).
// Read-only: nothing here writes to Airtable, texts or emails anyone.
import { maskEmail } from './otp.mjs';

const DAY_IDX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const addDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const dowOf = (date) => new Date(date + 'T12:00:00Z').getUTCDay();
const OPEN = new Set(['new', 'in_review', 'approved', 'done']);

/** Mask a phone number to its last 4 digits only ("(•••) •••-0142"). Never exposes area code or exchange digits. */
export function maskPhoneLast4(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? `(•••) •••-${digits.slice(-4)}` : '•••';
}

/** "4pm" / "3:10pm" -> minutes after midnight (null if unknown). */
function mins(t) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(String(t || '').trim());
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === 'pm') h += 12;
  return h * 60 + Number(m[2] || 0);
}

function inPause(e, date) {
  const s = e.pauseStart || null;
  const end = e.pauseEnd || null;
  if (!s && !end) return false;
  return (!s || date >= s) && (!end || date <= end);
}

function toClosureMap(closures) {
  if (!closures) return new Map();
  if (closures instanceof Map) return closures;
  const map = new Map();
  for (const c of closures) {
    if (typeof c === 'string') map.set(c, { date: c, title: 'Studio closed' });
    else if (c && typeof c.date === 'string') map.set(c.date, { date: c.date, title: String(c.title || 'Studio closed').trim() || 'Studio closed' });
  }
  return map;
}

/**
 * The family's next `days` days (today first). Each item is one child in one class on one date:
 *   kind: 'regular' | 'makeup' | 'trial'
 *   state: 'scheduled' | 'present' | 'missed' | 'absence' | 'requested' | 'confirmed' | 'paused'
 * Studio closures omit regular classes on closed dates and attach `closure` (title) to that day.
 * Requests only change what a family sees about their own plan; they never book anything.
 */
export function buildFamilyWeek({ children, classesById, requests = [], closures = null, today, days = 7 }) {
  const out = [];
  const reqs = requests.filter((r) => OPEN.has(r.status));
  const closedMap = toClosureMap(closures);
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    const dow = dowOf(date);
    const closure = closedMap.get(date)?.title || null;
    const items = [];
    if (!closure) {
      for (const c of children) {
        const hist = new Map((c.history || []).filter((h) => h.date === date && !h.unmarked).map((h) => [h.classId, h.present]));
        const absences = reqs.filter((r) => r.type === 'absence' && r.studentId === c.id && r.payload?.date === date);
        for (const e of c.enrollments || []) {
          const cl = classesById.get(e.classId);
          if (!cl || DAY_IDX[cl.day] !== dow) continue;
          if (/cancel|unenrol|inactive/i.test(String(e.status || ''))) continue;
          if (e.firstDay && date < e.firstDay) continue;
          if (e.lastDay && date > e.lastDay) continue;
          let state = 'scheduled';
          if (inPause(e, date)) state = 'paused';
          else if (hist.has(cl.id)) state = hist.get(cl.id) ? 'present' : 'missed';
          else if (absences.some((r) => !r.payload.classId || r.payload.classId === cl.id)) state = 'absence';
          items.push({ childId: c.id, firstName: c.firstName, classId: cl.id, title: cl.title || cl.name, time: cl.time, kind: 'regular', state });
        }
        for (const r of reqs) {
          if (r.type !== 'makeup' || r.studentId !== c.id || r.payload?.date !== date) continue;
          const cl = classesById.get(r.payload.classId);
          if (!cl) continue;
          const state = hist.has(cl.id) ? (hist.get(cl.id) ? 'present' : 'missed') : r.status === 'done' || r.status === 'approved' ? 'confirmed' : 'requested';
          items.push({ childId: c.id, firstName: c.firstName, classId: cl.id, title: cl.title || cl.name, time: cl.time, kind: 'makeup', state });
        }
      }
      for (const r of reqs) {
        if (r.type !== 'trial' || r.payload?.date !== date) continue;
        const cl = classesById.get(r.payload.classId);
        if (!cl) continue;
        items.push({ childId: null, firstName: String(r.payload.firstName || 'Friend'), classId: cl.id, title: cl.title || cl.name, time: cl.time, kind: 'trial', state: r.status === 'done' || r.status === 'approved' ? 'confirmed' : 'requested' });
      }
    }
    items.sort((a, b) => (mins(a.time) ?? 9999) - (mins(b.time) ?? 9999) || a.firstName.localeCompare(b.firstName));
    out.push({ date, day: DAY_NAMES[dow], today: i === 0, ...(closure ? { closure } : {}), items });
  }
  return { start: today, days: out };
}

/**
 * How the studio reaches the signed-in guardian(s), masked (phones last 4 digits only).
 * Email-only = no phone on file but an email. channel: 'text' | 'email' | 'none'.
 */
export function reachFor(contacts) {
  const phone = contacts.map((c) => c.phone).find(Boolean) || null;
  const email = contacts.map((c) => c.email).find(Boolean) || null;
  return {
    channel: phone ? 'text' : email ? 'email' : 'none',
    phone: phone ? maskPhoneLast4(phone) : null,
    email: email ? maskEmail(email) : null,
  };
}
