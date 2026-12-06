// v1.14.8 (follow-up to v1.14.7, Gabe 20 Nov 2026 3:25 PM): what is still open in the end-of-day class evaluation, shared by the
// last-class banner ("2 classes to evaluate · 1 Move of the Day claim to confirm") and the review step ("1 of 2 saved").
// Saved evaluations are coach-only data: they are read only with a coach session; without one the count stays unknown (null).
import { signal } from '@preact/signals';
import { api } from '../api';
import { isPlaceholderRow } from '../domain/placeholder';
import { motdClaimed, motdDate } from './moveOfDay';
import { classes, elevation, rows } from './store';

/** Class ids with a saved evaluation for `date` (null = not loaded). */
export const evalSaved = signal<{ date: string; classIds: Set<string> } | null>(null);

const coachTok = () => {
  const e = elevation.value;
  return e && e.expiresAt > Date.now() && (e.role === 'coach' || e.role === 'admin') ? e.token : null;
};

/** Classes taught on `date`: at least one real student marked Present. Same rule as the review step. */
export function taughtClassIds(date: string): string[] {
  const all = rows.value;
  return classes.value.filter((c) => all.some((r) => r.classId === c.id && r.date === date && r.present && r.role === 'student' && !isPlaceholderRow(r))).map((c) => c.id);
}

export function setEvalSaved(date: string, classIds: Iterable<string>) {
  evalSaved.value = { date, classIds: new Set(classIds) };
}

/** `token`: the coach token captured when the class was completed (Coach mode ends right after, clearing the session). */
export async function loadEvaluationStatus(date: string, token: string | null = null): Promise<void> {
  const tok = token ?? coachTok();
  if (!tok) return;
  try {
    const r = await api.getEvaluations(date, tok);
    setEvalSaved(date, r.evaluations.map((e) => e.classId));
  } catch {
    /* unknown: the banner falls back to a general line */
  }
}

/** Classes taught on `date` still without a saved evaluation; null while unknown. */
export function classesToEvaluate(date: string): number | null {
  const s = evalSaved.value;
  if (!s || s.date !== date) return null;
  return taughtClassIds(date).filter((id) => !s.classIds.has(id)).length;
}

/** Student-claimed Move of the Day marks for `date` that no coach has kept or removed yet. */
export function claimsToConfirm(date: string): number {
  if (motdDate.value !== date) return 0;
  return rows.value.filter((r) => r.date === date && motdClaimed.value.has(r.id)).length;
}

