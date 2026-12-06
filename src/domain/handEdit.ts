// v1.14.68 (Gemini LIVE review MED-4): when does a coach's edit make a text "their own words" (signed without the AI-help note)?
// Before, ANY keystroke did, so fixing one typo stripped the disclosure. Now: only when at least half of the words in the text are
// the coach's own (not in the last AI version). Fixing typos, shortening, or adding a few words keeps "(drafted with some AI help)".
// The sign-off line itself is ignored on both sides.

const SIGN_OFF = /\s*(?:-|Aloha,|Thanks,)\s*[^\n()]{1,60}(?: \(drafted with (?:some )?AI help\))?\s*$/i;

export function wordsOf(text: string): string[] {
  return String(text ?? '')
    .replace(SIGN_OFF, '')
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Share (0..1) of the edited text's words that are NOT in the AI version (as a multiset, so repeats count). */
export function newWordShare(aiText: string, edited: string): number {
  const pool = new Map<string, number>();
  for (const w of wordsOf(aiText)) pool.set(w, (pool.get(w) ?? 0) + 1);
  const mine = wordsOf(edited);
  if (!mine.length) return 0;
  let fresh = 0;
  for (const w of mine) {
    const n = pool.get(w) ?? 0;
    if (n > 0) pool.set(w, n - 1);
    else fresh += 1;
  }
  return fresh / mine.length;
}

export const HAND_EDIT_SHARE = 0.5;
/** true when the coach rewrote it (half or more of the words are theirs). */
export const isHandRewritten = (aiText: string, edited: string) => newWordShare(aiText, edited) >= HAND_EDIT_SHARE;
