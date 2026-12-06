// v1.14.62 (Gabe item 12, 23 Nov): the end-of-class review opens with THIS WEEK's absence check-ins, even when no class was
// marked complete today (the old absence cards only came from "Mark attendance completed"). Source: the same read-only
// Check-ins data Office uses ("Missed 2+ classes"). Each student who missed a regular class in the last 7 days (not paused)
// gets ONE draft card to their guardian. Drafts only: a coach approves and sends with their PIN, and the server signs it
// "<Coach> (drafted with AI help)". Nothing is texted from here.
import { api } from '../api';
import { checkinDraft, type Concern, type StudentSignals } from '../domain/retention';
import { todayInStudioTz } from '../domain/dates';
import { addDaysIso } from '../domain/closures';
import { absenceSummary, absenceWeek, missesBetween } from '../domain/absenceRule';
import type { RetentionEvent } from '../api/contract';
import { loadRetention, retentionDone, retentionMerged, retentionRows, retentionStudents } from './retention';
import { messages, queueProposal } from './messages';
import { elevation } from './store';
import { officeStatus } from './office';

export const WEEK_ABSENCE_DAYS = 7;

/** Students with a missed regular class in [today-7, today) and not paused now; the latest miss first. */
export function weekAbsentees(rows: { signals: StudentSignals; concerns: Concern[] }[], events: Map<string, [string, string, number, ...unknown[]][]>, today: string) {
  // v1.14.86 (CALAHR item 8): the ONE absence rule (src/domain/absenceRule.ts): marked Absent only, the current HST week
  const { from } = absenceWeek(today);
  const out: { signals: StudentSignals; concern: Concern; missed: string[] }[] = [];
  for (const r of rows) {
    if (r.signals.pausedNow) continue;
    const ev = (events.get(r.signals.student.id) ?? []) as unknown as RetentionEvent[];
    const missed = missesBetween(ev, from, today);
    // came back later in the week: no check-in needed
    if (!missed.length || (r.signals.lastPresent && r.signals.lastPresent > missed[missed.length - 1])) continue;
    out.push({ signals: r.signals, concern: r.concerns[0] ?? { kind: 'no-class', why: 'Missed class this week', weight: 0 }, missed });
  }
  return out.sort((a, b) => b.signals.missedSinceLast - a.signals.missedSinceLast || a.signals.student.name.localeCompare(b.signals.student.name));
}

/**
 * v1.14.68 (Gemini LIVE review MED-5): idempotent. Messages opens call this every time; a student + their latest missed date is
 * queued ONCE on this device, even after the card was sent, skipped or cleared (remembered 14 days), and never when the student
 * already has an absence / check-in card this week (from "Mark attendance completed" too), matched by student id or name.
 */
const QUEUED_KEY = 'mima.weekAbsenceQueued';
const ABSENCE_KINDS = new Set(['absence-checkin', 'why-absent', 'retention-checkin', 'miss-you']);
export function loadQueued(today: string): Record<string, string> {
  try {
    const all = JSON.parse(globalThis.localStorage?.getItem(QUEUED_KEY) ?? '{}') as Record<string, string>;
    const keep = addDaysIso(today, -14);
    return Object.fromEntries(Object.entries(all).filter(([, d]) => typeof d === 'string' && d >= keep));
  } catch {
    return {};
  }
}
function saveQueued(map: Record<string, string>) {
  try { globalThis.localStorage?.setItem(QUEUED_KEY, JSON.stringify(map)); } catch { /* private mode: memory only (the card check still applies) */ }
}
export const queuedKey = (studentId: string, lastMissed: string) => `${studentId}:${lastMissed}`;

let running: Promise<number> | null = null;
/** Queue the week's absence drafts (once per student per week). Returns how many new cards were added. */
export function queueWeekAbsences(given?: string): Promise<number> {
  if (running) return running;
  running = (async () => {
    const e = elevation.value;
    const token = e && e.expiresAt > Date.now() ? e.token : null;
    if (!token || officeStatus.value?.retention === false) return 0;
    await loadRetention();
    if (!retentionStudents.value) return 0;
    const today = given ?? retentionStudents.value.today ?? todayInStudioTz();
    const list = weekAbsentees(retentionRows.value, retentionMerged.value.events as never, today);
    const { from } = absenceWeek(today); // v1.14.86: the same week as the list above
    const recent = messages.value.filter((m) => (m.weekAbsence || ABSENCE_KINDS.has(m.kind)) && m.date >= from);
    const haveIds = new Set(recent.map((m) => m.studentId).filter(Boolean));
    const haveNames = new Set(recent.map((m) => m.studentName.trim().toLowerCase()));
    const queued = loadQueued(today);
    const todo = list.filter((a) => !haveIds.has(a.signals.student.id) && !haveNames.has(a.signals.student.name.trim().toLowerCase())
      && !retentionDone.value[a.signals.student.id] && !queued[queuedKey(a.signals.student.id, a.missed[a.missed.length - 1])]);
    if (!todo.length) return 0;
    let guardians: Record<string, { guardians: { name: string; phone: string | null }[] }> = {};
    for (let i = 0; i < todo.length; i += 25) {
      try {
        guardians = { ...guardians, ...(await api.getRetentionGuardiansBatch(todo.slice(i, i + 25).map((a) => a.signals.student.id), token)) };
      } catch {
        /* no guardian on the card: the coach sees "no phone" and can skip it */
      }
    }
    for (const a of todo) {
      const g = guardians[a.signals.student.id]?.guardians?.find((x) => x.phone) ?? guardians[a.signals.student.id]?.guardians?.[0] ?? null;
      const last = a.missed[a.missed.length - 1];
      queueProposal({
        kind: 'retention-checkin',
        studentName: a.signals.student.name,
        classLabel: 'Absent this week',
        date: last,
        guardianName: g?.name ?? null,
        guardianPhone: g?.phone ?? null,
        text: checkinDraft(a.signals, a.concern, g?.name ?? null, today),
        weekAbsence: true,
        studentId: a.signals.student.id,
        note: `Absent this week (${absenceSummary(a.missed.length, a.signals.missedSinceLast)}). Draft only: check Quo and the family notes, then approve. It is signed "(drafted with some AI help)".${g?.phone ? '' : ' No guardian phone on file.'}`,
      });
      queued[queuedKey(a.signals.student.id, last)] = last;
    }
    saveQueued(queued);
    return todo.length;
  })().finally(() => {
    running = null;
  });
  return running;
}
