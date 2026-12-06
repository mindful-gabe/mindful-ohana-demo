// v1.14.43 (CALAHR 23 Nov H): the walk-in / Add student search lists first-name prefix matches first ("Mi" -> Mika, Milo before
// Jamie Mitchell), then any other word that starts with the text, then the rest. Stable: the server's order is kept inside a group.
// Gemini review of v1.14.44 (5.2): a query of several words ("Mika H") ranks too: each typed word must start a name word, in
// order; first group when the first typed word starts the first name.
export function rankByNamePrefix<T>(items: readonly T[], q: string, nameOf: (t: T) => string): T[] {
  const parts = q.trim().toLowerCase().split(/[\s-]+/).filter(Boolean);
  if (!parts.length) return [...items];
  const tier = (t: T) => {
    const words = String(nameOf(t) || '').toLowerCase().split(/[\s-]+/).filter(Boolean);
    if (parts.length === 1) {
      const text = parts[0];
      if (words[0]?.startsWith(text)) return 0;
      if (words.some((w) => w.startsWith(text))) return 1;
      return 2;
    }
    // every typed word matches a later name word than the one before it
    let from = 0;
    let firstAt = -1;
    for (const p of parts) {
      const at = words.findIndex((w, i) => i >= from && w.startsWith(p));
      if (at < 0) return 2;
      if (firstAt < 0) firstAt = at;
      from = at + 1;
    }
    return firstAt === 0 ? 0 : 1;
  };
  return items.map((t, i) => ({ t, i, k: tier(t) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.t);
}

/** Letters typed before "Create new student" is offered (fewer letters nearly always means an existing student). */
export const CREATE_NEW_MIN_LETTERS = 3;
