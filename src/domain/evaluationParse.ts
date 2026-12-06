// v1.14.7 (Gabe 20 Nov 2026 3:25 PM): the class evaluation's picks FROM THE COACH'S WORDS, on the iPad. Used while the AI key is
// not set (and as a fallback when the AI fails). Simple and predictable: each sentence / "and"-clause is read for one kind of
// mark (Excellent / Poor / Unacceptable / Move of the Day) and the first names of the class's students mentioned in it.
// The coach always checks and can change every pick before saving.
import type { CoachRating, CurriculumStatus } from '../api/contract';

export interface EvalStudent {
  rowId: string;
  first: string;
  full: string;
  /** Other names the coach may say (nickname / "prefers"). */
  also?: string[];
}
export interface LocalPicks {
  curriculum: { status: CurriculumStatus | null; note: string };
  ratings: { rowId: string; rating: CoachRating }[];
  motd: string[];
}

const KINDS: [RegExp, CoachRating | 'motd'][] = [
  [/\bmove of (the )?day\b/i, 'motd'],
  [/\b(unacceptable|major concern)\b/i, 'unacceptable'],
  [/\b(poor(ly)?|minor concern)\b/i, 'poor'],
  [/\b(excellent|did great( today)?|great today)\b/i, 'excellent'],
];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function curriculumStatusOf(text: string): CurriculumStatus | null {
  const t = text.toLowerCase();
  if (/\b(differ(ed|ent)?|instead|changed|switched|didn'?t do the plan|did not do the plan|something else)\b/.test(t)) return 'differed';
  if (/\b(added|extra|plus|also did|on top of)\b/.test(t)) return 'added';
  if (/\b(as planned|did the plan(ned)?|followed the plan|did the (planned )?curriculum|stuck to the plan|did what was planned)\b/.test(t)) return 'did';
  return null;
}

/**
 * The words that point to ONE student of the class: first name, nickname and each part of the full name, minus any word two
 * students share ("Sample Kid Alpha" and "Sample Kid Foxtrot" -> "Alpha" / "Foxtrot", never "Sample").
 */
export function nameKeys(students: EvalStudent[]): Map<string, string[]> {
  const words = (s: EvalStudent) => [...new Set([s.first, ...(s.also ?? []), ...s.full.split(/\s+/)].map((w) => (w || '').trim().toLowerCase()).filter((w) => w.length > 1))];
  const count = new Map<string, number>();
  for (const s of students) for (const w of words(s)) count.set(w, (count.get(w) ?? 0) + 1);
  return new Map(students.map((s) => [s.rowId, words(s).filter((w) => count.get(w) === 1)]));
}

export function parseEvaluation(text: string, students: EvalStudent[]): LocalPicks {
  const keys = nameKeys(students);
  const says = (s: EvalStudent, part: string) => (keys.get(s.rowId) ?? []).some((w) => new RegExp(`\\b${esc(w)}\\b`, 'i').test(part));
  const ratings = new Map<string, CoachRating>();
  const motd = new Set<string>();
  const clauses = String(text || '')
    .split(/[.!?;\n]+\s*|\s+(?:and then|then|also)\s+/i)
    .map((c) => c.trim())
    .filter(Boolean);
  let curriculumNote = '';
  for (const c of clauses) {
    if (!curriculumNote && curriculumStatusOf(c)) curriculumNote = c;
    // "Kai and Lani were excellent, Noa was poor and Moana got move of the day": names with no mark yet wait for the next mark.
    let waiting: EvalStudent[] = [];
    for (const part of c.split(/,|\s+(?:and|but)\s+/i)) {
      const named = students.filter((s) => says(s, part));
      const kinds = KINDS.filter(([re]) => re.test(part)).map(([, k]) => k);
      if (!kinds.length) {
        waiting = [...waiting, ...named];
        continue;
      }
      for (const s of [...waiting, ...named])
        for (const k of kinds) {
          if (k === 'motd') motd.add(s.rowId);
          else if (!ratings.has(s.rowId)) ratings.set(s.rowId, k);
        }
      waiting = [];
    }
  }
  return {
    curriculum: { status: curriculumStatusOf(text), note: curriculumNote },
    ratings: [...ratings].map(([rowId, rating]) => ({ rowId, rating })),
    motd: [...motd],
  };
}
