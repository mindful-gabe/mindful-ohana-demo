// Mindful Ohana (v1.14.114): one child's class schedule, behind FAMILY_FLAG_CHILD_SCHEDULE (TEST on, LIVE off).
// Read-only over data the family can already see: the child's own enrollments, the class list, studio closures, and the child's
// own attendance. Never writes Airtable, never texts or emails anyone. The caller MUST check the child belongs to the signed-in
// family before calling buildChildSchedule.
import { buildFamilyWeek } from './home.mjs';

export const CHILD_SCHEDULE_DAYS = 28;
const DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function minutes(t) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(String(t || '').trim());
  if (!m) return 9999;
  return ((Number(m[1]) % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0)) * 60 + Number(m[2] || 0);
}

/**
 * The child's regular weekly classes (active enrollments; ended or cancelled ones left out) and the next `days` days with a class
 * or a studio closure, in Hawaii time. States per date come from the Family Home rules (paused, present / missed once marked,
 * closures skip regular classes; enrollment first / last day respected). Requests are never read here.
 */
export function buildChildSchedule({ child, classesById, closures = null, today, days = CHILD_SCHEDULE_DAYS }) {
  const weekly = [];
  for (const e of child.enrollments || []) {
    if (/cancel|unenrol|inactive/i.test(String(e.status || ''))) continue;
    if (e.lastDay && e.lastDay < today) continue;
    const cl = classesById.get(e.classId);
    if (!cl) continue;
    weekly.push({
      classId: cl.id,
      title: cl.title || cl.name || 'Class',
      day: cl.day || null,
      time: cl.time || null,
      ...(e.firstDay && e.firstDay > today ? { startsOn: e.firstDay } : {}),
      ...(e.lastDay ? { endsOn: e.lastDay } : {}),
      ...(e.pauseStart || e.pauseEnd ? { pause: { start: e.pauseStart || null, end: e.pauseEnd || null } } : {}),
    });
  }
  weekly.sort((a, b) => DAY_ORDER.indexOf(a.day) - DAY_ORDER.indexOf(b.day) || minutes(a.time) - minutes(b.time));
  const week = buildFamilyWeek({ children: [child], classesById, requests: [], closures, today, days });
  const upcoming = week.days
    .filter((d) => d.items.length > 0 || d.closure)
    .map((d) => ({ date: d.date, day: d.day, today: d.today, ...(d.closure ? { closure: d.closure } : {}),
      items: d.items.map((i) => ({ classId: i.classId, title: i.title, time: i.time, state: i.state })) }));
  const next = upcoming.flatMap((d) => d.items.filter((i) => i.state === 'scheduled').map((i) => ({ date: d.date, ...i })))[0] || null;
  return { today, days, weekly, upcoming, next };
}
