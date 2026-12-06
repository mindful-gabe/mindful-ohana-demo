// v1.8.5: absence check-ins. READ ONLY: nothing is written to Airtable or Quo, nothing is sent.
// For each absent row of a completed class: read the row's own notes (Airtable) and, when QUO_API_KEY is set, the
// last 7 days of Quo messages between the studio line and each guardian. A message or note that says the student will
// be out (sick, travel, "won't make it") marks the absence KNOWN, with a short quoted snippet (<= 140 chars) for the
// coach. Otherwise the app drafts a proposed check-in text (coach approves; never auto-sent). Message history stays
// on the server: only the matched snippet leaves it.
import { isRecId, F, ENR, formulaNameFragment, linkIds, classLabel } from './mapping.mjs';
import { DEFAULT_TZ, dayIn } from './studioTime.mjs';

/** Current_Attendances notes read for absence reasons (same field IDs in TEST and LIVE, checked 18 Nov 2026). */
export const ABSENCE_NOTE_FIELDS = Object.freeze({ coachNotes: 'fldDemoGjgsXRgsSf', adminReviewNotes: 'fldDemoYfgWSgdrcq' });
export const ABSENCE_LOOKBACK_DAYS = 7;
/** v1.14: family messages are read for 30 days (break / quitting signals and the "Recent messages" lines). */
export const FAMILY_LOOKBACK_DAYS = 30;
/** v1.14: how far ahead the student's own rows are read (next class days, make-ups already booked). */
export const UPCOMING_DAYS = 14;
const MAKEUP_NAMES = new Set(['Make Up', 'Makeup', 'mu - make-up', 'DEPRECATED - mu - make-up']);

// v1.14: the family says the student is on a break / stopping. Then no generic absence text: a suggestion card instead.
const FAMILY = [
  { kind: 'break', re: /\b(on|taking|take|takes|need|needs|needing) (a |some )?(little |short |long )?(break|time off|pause)\b/i },
  { kind: 'break', re: /\b(pause|pausing|paused|hold|freeze|freezing) (his |her |their |the )?(membership|classes|class|enrollment)\b/i },
  { kind: 'quit', re: /\b(quit|quitting|stop(ping)? (coming|classes|class|martial arts|karate)|cancel(l?ing)? (his |her |their |the |our )?(membership|enrollment|classes)|withdraw(ing)?|no longer (be )?(coming|attending|doing))\b/i },
];
const NEG_FAMILY = /\b(not|no|isn'?t|won'?t|don'?t|doesn'?t|never)\s+(\w+\s+){0,2}$/i;

/** v1.14: { kind: 'break' | 'quit', snippet } from one incoming family message, or null. */
export function familySignal(text) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  for (const { kind, re } of FAMILY) {
    const m = re.exec(t);
    if (!m || NEG_FAMILY.test(t.slice(0, m.index))) continue;
    const start = Math.max(0, Math.min(m.index - 50, t.length - 140));
    return { kind, snippet: t.length <= 140 ? t : `${start > 0 ? '…' : ''}${t.slice(start, start + 138).trim()}…` };
  }
  return null;
}

/** Phone numbers and emails out of any text the server hands to the coach's screen or to the AI. */
export function redactContact(text) {
  return String(text ?? '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[phone]');
}

// Conservative keyword rules: an incoming message or a note that says the student will be out.
// LONG reasons (trips) may come days ahead; SAME-DAY reasons (sick, "won't make it") count only from today or yesterday.
const LONG = [/\btravel(l?ing)?\b/i, /\bvacation\b/i, /\bout of town\b/i, /\bon (a )?trip\b/i, /\boff[- ]island\b/i, /\bwill be absent\b/i, /\bmiss(ing)? class(es)? (this|all) week\b/i];
const SAME_DAY = [
  /\b(is|was|been|feeling|got|getting|came down) (sick|ill)\b/i, /\bsick\b/i, /\bfever\b/i, /\bflu\b/i, /\bcovid\b/i, /\bthrow(ing|s)? up\b/i, /\bvomit/i,
  /\b(won'?t|wont|can'?t|cant|cannot|will not|not going to) (be able to )?(make it|attend|come)\b(?! (early|late|back|in early))/i,
  /\b(miss|missing|skip|skipping) (class|today|tonight)\b/i, /\bnot coming\b/i,
];
// A match right after one of these is not a reason ("not sick anymore", "doesn't want to miss class").
const NEGATED = /\b(not|no longer|isn'?t|wasn'?t|doesn'?t want to|don'?t want to|never|without)\s+(\w+\s+){0,2}$/i;

/** The matched snippet (<= 140 chars, centred on the match) or null. recent = written today or yesterday. */
export function absenceReason(text, { recent = true } = {}) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (/\b(any ?more|no longer)\b/i.test(t) && /\bsick|fever|flu\b/i.test(t)) return null; // "not sick anymore"
  for (const re of recent ? [...LONG, ...SAME_DAY] : LONG) {
    const m = re.exec(t);
    if (!m) continue;
    if (NEGATED.test(t.slice(0, m.index)) && !/^(won|can|will not|cannot|not going)/i.test(m[0])) continue;
    if (t.length <= 140) return t;
    const start = Math.max(0, Math.min(m.index - 50, t.length - 140));
    return `${start > 0 ? '…' : ''}${t.slice(start, start + 138).trim()}…`;
  }
  return null;
}

/**
 * Quo's public API (formerly OpenPhone): the studio line's phone-number id (GET /v1/phone-numbers), then
 * GET /v1/messages?phoneNumberId=…&participants=…&createdAfter=…&maxResults=50. Read only. Any failure -> { ok: false }.
 */
export async function quoRecent(sms, phone, sinceIso, fetchImpl, cache) {
  const get = async (pathAndQuery) => {
    const r = await fetchImpl(`${sms.base}${pathAndQuery}`, { method: 'GET', headers: { Authorization: sms.key }, redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`quo ${r.status}`);
    return r.json();
  };
  try {
    if (!cache.phoneNumberId) {
      const j = await get('/v1/phone-numbers');
      const hit = (Array.isArray(j?.data) ? j.data : []).find((p) => String(p?.number ?? p?.phoneNumber ?? '').replace(/[^\d+]/g, '') === sms.from);
      if (!hit?.id) return { ok: false, messages: [] };
      cache.phoneNumberId = hit.id;
    }
    const qs = new URLSearchParams({ phoneNumberId: cache.phoneNumberId, createdAfter: sinceIso, maxResults: '50' });
    qs.append('participants', phone);
    const j = await get(`/v1/messages?${qs}`);
    const data = Array.isArray(j?.data) ? j.data : [];
    // Keep only messages that are really with this family's number (never trust the filter alone).
    const norm = (v) => String(v ?? '').replace(/[^\d+]/g, '');
    const withPhone = data.filter((m) => [m?.from, ...(Array.isArray(m?.to) ? m.to : [m?.to]), ...(Array.isArray(m?.participants) ? m.participants : [])].map(norm).includes(phone));
    if (data.length && !withPhone.length) return { ok: false, messages: [] }; // can't tell whose messages these are
    const messages = withPhone.map((m) => ({
      text: typeof m?.text === 'string' ? m.text : typeof m?.body === 'string' ? m.body : typeof m?.content === 'string' ? m.content : '',
      direction: m?.direction === 'outgoing' ? 'outgoing' : 'incoming',
      createdAt: typeof m?.createdAt === 'string' ? m.createdAt : null,
    }));
    return { ok: true, messages };
  } catch {
    return { ok: false, messages: [] };
  }
}

const textOf = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(' ') : '');

/**
 * One entry per row id. guardians: [{ name, phone, primary }] (coach-only, as in Messages; primary = Students.guardian_1);
 * quo: 'checked' | 'no_key' | 'failed'; known: { snippet, source: 'quo' | 'airtable' } | null; textedToday: an outgoing Quo
 * message to a guardian today (HST).
 * v1.14, all READ only:
 *   upcoming   the student's rows in the next 14 days [{ date, classLabel, makeup }] (next class days for the "next week" check)
 *   weekdays   the days their classes run (0 = Sunday), from those rows and the missed class
 *   makeup     the first make-up booked after the miss { date, classLabel } -> no absence text
 *   family     { kind: 'break' | 'quit', snippet, date } from a family message in the last 30 days -> a suggestion card, no absence text
 *   enrollmentStatus  the row's enrollment status (Enrollments.status), to flag a mismatch with `family`
 *   recent     the last 3 messages with the family [{ direction, text, date }] (phones and emails removed)
 * Message bodies are never logged.
 */
export async function checkAbsences({ client, cfg, rowIds, nowMs, todayHst, fetchImpl, toE164, cache = {}, budgetMs = 7000, clockMs = () => Date.now() }) {
  const since7 = nowMs - ABSENCE_LOOKBACK_DAYS * 86_400_000;
  const since = new Date(nowMs - FAMILY_LOOKBACK_DAYS * 86_400_000).toISOString();
  const yesterday = new Date(Date.parse(`${todayHst}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const started = clockMs();
  const out = [];
  for (const id of rowIds) {
    if (!isRecId(id)) continue;
    // A time budget keeps each call well under the function limit; the iPad sends the rest next time.
    if (out.length && clockMs() - started > budgetMs) break;
    const rec = await client.getRecord(id).catch(() => null);
    if (!rec) {
      out.push({ rowId: id, missing: true, guardians: [], pronoun: null, quo: 'failed', known: null, textedToday: false });
      continue;
    }
    const f = rec.fields || {};
    const sid = linkIds(f[F.student]).find((x) => isRecId(x)) ?? null;
    const missedDate = typeof f[F.date] === 'string' ? f[F.date].slice(0, 10) : todayHst;
    const entry = { rowId: id, guardians: [], primaryOnFile: false, pronoun: null, quo: cfg.sms ? 'checked' : 'no_key', known: null, textedToday: false, upcoming: [], weekdays: [], makeup: null, family: null, enrollmentStatus: null, recent: [] };
    entry.weekdays = [new Date(`${missedDate}T00:00:00Z`).getUTCDay()];
    // 1. The row's own notes (Airtable, read only).
    for (const fid of Object.values(ABSENCE_NOTE_FIELDS)) {
      const snippet = absenceReason(textOf(f[fid]));
      if (snippet) {
        entry.known = { snippet, source: 'airtable' };
        break;
      }
    }
    let studentName = null;
    if (sid) {
      const g = await client.guardiansOfStudent(sid).catch(() => ({ guardians: [], pronoun: null }));
      entry.guardians = (Array.isArray(g) ? g : g.guardians) || [];
      entry.pronoun = Array.isArray(g) ? null : g.pronoun ?? null;
      studentName = Array.isArray(g) ? null : g.studentName ?? null;
      entry.primaryOnFile = entry.guardians.some((x) => x.primary);
    }
    // 2. v1.14 (A4/A5): the student's own rows for the next two weeks (READ only).
    const fragment = formulaNameFragment(studentName);
    if (sid && fragment && client.upcomingStudentRows) {
      const from = new Date(Date.parse(`${missedDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      const to = new Date(Date.parse(`${todayHst}T00:00:00Z`) + UPCOMING_DAYS * 86_400_000).toISOString().slice(0, 10);
      const rows = await client.upcomingStudentRows(fragment, from, to).catch(() => ({ records: [] }));
      const mine = (rows.records || []).filter((r) => linkIds(r.fields?.[F.student]).includes(sid));
      const classIds = [...new Set(mine.flatMap((r) => linkIds(r.fields?.[F.classLink])))];
      const info = classIds.length && client.classInfo ? await client.classInfo(classIds).catch(() => new Map()) : new Map();
      const labelOf = (r) => {
        const c = info.get(linkIds(r.fields?.[F.classLink])[0]);
        return c ? classLabel(c.name, c.simpleName) || 'class' : 'class';
      };
      const days = new Set(entry.weekdays);
      for (const r of mine.sort((a, b) => String(a.fields?.[F.date]).localeCompare(String(b.fields?.[F.date])))) {
        const date = String(r.fields?.[F.date] ?? '').slice(0, 10);
        const detail = textOf(r.fields?.[F.detail]) || (typeof r.fields?.[F.detail] === 'object' ? r.fields[F.detail]?.name : '') || '';
        if (!date || /hidden|withdrawn|misfire|chose not/i.test(detail)) continue;
        const makeup = MAKEUP_NAMES.has(detail);
        entry.upcoming.push({ date, classLabel: labelOf(r), makeup });
        if (makeup && !entry.makeup) entry.makeup = { date, classLabel: labelOf(r) };
        if (!makeup) days.add(new Date(`${date}T00:00:00Z`).getUTCDay());
      }
      entry.weekdays = [...days].sort();
    }
    // 3. v1.14 (A6): the enrollment status of this row's enrollment (READ only).
    const enr = linkIds(f[F.enrollment])[0];
    if (enr && client.enrollmentRecords) {
      const e = (await client.enrollmentRecords([enr]).catch(() => []))[0];
      const st = e?.fields?.[ENR.status];
      entry.enrollmentStatus = typeof st === 'string' ? st : st && typeof st === 'object' && 'name' in st ? String(st.name) : null;
    }
    // 4. Quo messages with each guardian, last 30 days (server side; only snippets / the last 3 lines leave it, redacted).
    if (cfg.sms) {
      const all = [];
      for (const gd of entry.guardians) {
        const phone = toE164(gd.phone);
        if (!phone) continue;
        const r = await quoRecent(cfg.sms, phone, since, fetchImpl, cache);
        if (!r.ok) {
          entry.quo = 'failed';
          continue;
        }
        all.push(...r.messages);
        for (const m of r.messages) {
          const at = m.createdAt ? Date.parse(m.createdAt) : NaN;
          if (m.direction === 'outgoing' && m.createdAt && hstDay(m.createdAt, cfg.timezone) === todayHst) entry.textedToday = true;
          if (!entry.known && m.direction === 'incoming' && Number.isFinite(at) && at >= since7) {
            const day = hstDay(m.createdAt, cfg.timezone);
            const snippet = absenceReason(m.text, { recent: day === todayHst || day === yesterday });
            if (snippet) entry.known = { snippet, source: 'quo' };
          }
        }
      }
      const byTime = all.filter((m) => m.createdAt).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      for (const m of byTime) {
        if (m.direction !== 'incoming') continue;
        const sig = familySignal(m.text);
        if (sig) {
          entry.family = { ...sig, snippet: redactContact(sig.snippet), date: hstDay(m.createdAt, cfg.timezone) };
          break;
        }
      }
      entry.recent = byTime.slice(0, 3).map((m) => ({ direction: m.direction, text: redactContact(String(m.text || '')).slice(0, 160), date: hstDay(m.createdAt, cfg.timezone) }));
    }
    out.push(entry);
  }
  return out;
}

function hstDay(iso, tz) {
  const t = Date.parse(iso);
  // Platform phase 4: the studio's day (MiMA = Pacific/Honolulu: the same date as the old UTC-10 math).
  return Number.isFinite(t) ? dayIn(t, tz || DEFAULT_TZ) : '';
}
