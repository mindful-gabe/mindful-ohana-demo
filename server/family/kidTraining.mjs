// Phase 8: the kid's own "My training" card, behind FAMILY_FLAG_KID_TRAINING (and FAMILY_FLAG_KIDS).
import { streakOf } from './attendanceHistory.mjs';
// Only the signed-in kid's own student record. Age-appropriate by design: no percentages, no rankings or comparisons
// with other kids, no billing words, no coach notes, no other people's names. Read-only.

const DAY_IDX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const addDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const dowOf = (date) => new Date(date + 'T12:00:00Z').getUTCDay();
function mins(t) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(String(t || '').trim());
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === 'pm') h += 12;
  return h * 60 + Number(m[2] || 0);
}
const inPause = (e, d) => (e.pauseStart || e.pauseEnd ? (!e.pauseStart || d >= e.pauseStart) && (!e.pauseEnd || d <= e.pauseEnd) : false);
const gone = (e) => /cancel|unenrol|inactive/i.test(String(e.status || ''));

/** Kind words that never compare with anyone else. */
export function cheerFor({ streak, thisMonth, last60 = 0, onBreak }) {
  if (onBreak) return "You're on a break. Your belt and your moves will be right here when you're back!";
  if (streak == null) return last60 >= 1 ? `${last60} class${last60 === 1 ? '' : 'es'} in the last 2 months. Every class makes you stronger.` : 'Every black belt was once a white belt. See you on the mat!';
  if (streak >= 8) return `${streak} classes in a row! That's real dedication.`;
  if (streak >= 3) return `${streak} in a row! Keep that fire going.`;
  if (thisMonth >= 1) return `${thisMonth} class${thisMonth === 1 ? '' : 'es'} this month. Every class makes you stronger.`;
  return 'Every black belt was once a white belt. See you on the mat!';
}

/**
 * student: { rank, firstDay, enrollments, history }, classesById: Map, today 'YYYY-MM-DD', nowMinutes (HST).
 */
export function kidTraining({ assistingCredits = null, student, classesById, today, nowMinutes = 0 }) {
  const hist = [...(student.history || [])].filter((h) => h.date <= today).sort((a, b) => b.date.localeCompare(a.date));
  // one entry per date (present if present in any class that day)
  const byDate = new Map();
  for (const h of hist) if (!h.unmarked) byDate.set(h.date, (byDate.get(h.date) || false) || !!h.present);
  const dates = [...byDate.keys()].sort((a, b) => b.localeCompare(a));
  // Phase 9 rules: a Make Up covers a missed regular slot; Trials never count.
  let streak = streakOf(hist);
  const ym = today.slice(0, 7);
  // Robustness: the live Airtable directory doesn't read day-by-day attendance yet (history is []), so fall back to the
  // enrollment's presents_last_60_days count and hide the streak instead of showing a misleading 0.
  const historyKnown = dates.length > 0 || !!student.historyLive; // Phase 9: a live read with no rows is still known
  const thisMonth = historyKnown ? dates.filter((d) => d.startsWith(ym) && byDate.get(d)).length : null;
  const last60 = historyKnown ? dates.filter((d) => d > addDays(today, -60) && byDate.get(d)).length : Number(student.classes60) || 0;
  const recent = dates.slice(0, 8).reverse().map((d) => ({ date: d, present: byDate.get(d) }));
  if (!historyKnown) streak = null;

  const live = (student.enrollments || []).filter((e) => !gone(e));
  const onBreak = live.length > 0 && live.every((e) => inPause(e, today));
  const next = [];
  for (let i = 0; i < 14 && next.length < 3; i++) {
    const d = addDays(today, i);
    const dayItems = [];
    for (const e of live) {
      const cl = classesById.get(e.classId);
      if (!cl || DAY_IDX[cl.day] !== dowOf(d) || inPause(e, d)) continue;
      const m = mins(cl.time);
      if (i === 0 && m != null && m + 60 <= nowMinutes) continue; // today's class is over
      dayItems.push({ date: d, day: cl.day, time: cl.time, title: cl.title || cl.name, today: i === 0 });
    }
    dayItems.sort((a, b) => (mins(a.time) ?? 0) - (mins(b.time) ?? 0));
    next.push(...dayItems);
  }
  const since = student.firstDay && /^\d{4}-\d{2}-\d{2}$/.test(student.firstDay) ? student.firstDay : null;
  return {
    rank: student.rank || null,
    since,
    historyKnown,
    assistingCredits: assistingCredits > 0 ? assistingCredits : null, // Phase 11: null = show nothing
    streak,
    thisMonth,
    last60,
    recent,
    next: next.slice(0, 3),
    onBreak,
    cheer: cheerFor({ streak, thisMonth, last60, onBreak }),
  };
}
