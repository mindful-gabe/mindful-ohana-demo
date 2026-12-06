// Studio move curriculum, grouped by belt level. SAMPLE LIST: Gabe should edit it to match the MiMA
// curriculum. Kids pick favorites only from the moves at their belt level or below ("moves I've learned"). They can mark
// moves from the next level as "learning". Everything comes from this list: no free text, so nothing can leak.

export const CURRICULUM = Object.freeze([
  { level: 'white', label: 'White belt', belts: ['white'], moves: ['Shrimp (hip escape)', 'Bridge and roll', 'Front roll', 'Back roll', 'Breakfall', 'Technical stand-up', 'Horse stance', 'Bear crawl', 'Tiger crawl', 'Jab-cross', 'Front kick', 'Mindful breathing', 'Kiai!'] },
  { level: 'gray', label: 'Gray belts', belts: ['gray-white', 'gray', 'gray-black'], moves: ['Mount escape', 'Side-control escape', 'Scissor sweep', 'Hip-bump sweep', 'Double-leg takedown', 'Foot sweep', 'Monkey roll', 'Roundhouse kick'] },
  { level: 'yellow', label: 'Yellow belts', belts: ['yellow-white', 'yellow', 'yellow-black'], moves: ['Armbar', 'Americana', 'Single-leg takedown', 'Hip throw', 'Knee on belly', 'Guard pass'] },
  { level: 'orange', label: 'Orange belts', belts: ['orange-white', 'orange', 'orange-black'], moves: ['Triangle', 'Kimura', 'Flower sweep', 'Back take'] },
  { level: 'green', label: 'Green belts', belts: ['green-white', 'green', 'green-black'], moves: ['Elevator sweep', 'Rear-naked choke', 'Guillotine', 'Cross-collar choke'] },
  { level: 'advanced', label: 'Blue belt and up', belts: ['blue', 'purple', 'brown', 'black'], moves: ['Arm drag', 'Omoplata', 'Bow-and-arrow choke', 'Leg-drag pass'] },
].map((l) => Object.freeze({ ...l, belts: Object.freeze(l.belts), moves: Object.freeze(l.moves) })));

export const ALL_MOVES = Object.freeze(CURRICULUM.flatMap((l) => l.moves));

/** "Gray-White Belt, 1 White Stripe" → index into CURRICULUM (unknown or empty rank → 0, white). */
export function levelIndexOfRank(rank) {
  const key = String(rank || '').toLowerCase().split(/\s+belt\b/)[0].trim().replace(/\s+/g, '-');
  const i = CURRICULUM.findIndex((l) => l.belts.includes(key));
  return i < 0 ? 0 : i;
}
export function unlockedMoves(rank) {
  const i = levelIndexOfRank(rank);
  return new Set(CURRICULUM.slice(0, i + 1).flatMap((l) => l.moves));
}
export function learnableMoves(rank) {
  const i = levelIndexOfRank(rank);
  return new Set(CURRICULUM.slice(0, i + 2).flatMap((l) => l.moves));
}
/** The catalog as the kid sees it: each level marked done / mine / next / later. */
export function curriculumFor(rank) {
  const i = levelIndexOfRank(rank);
  return CURRICULUM.map((l, j) => ({ level: l.level, label: l.label, moves: [...l.moves], state: j < i ? 'done' : j === i ? 'mine' : j === i + 1 ? 'next' : 'later' }));
}
/** Server rule for PUT /kids/me/moves. */
export function cleanMoves(rank, favoriteMoves, techniques) {
  const un = unlockedMoves(rank);
  const le = learnableMoves(rank);
  const fav = [...new Set((Array.isArray(favoriteMoves) ? favoriteMoves : []).filter((m) => un.has(m)))].slice(0, 5);
  const tech = (Array.isArray(techniques) ? techniques : [])
    .filter((t) => t && ((t.status === 'got_it' && un.has(t.move)) || (t.status === 'learning' && le.has(t.move))))
    .slice(0, 40)
    .map((t) => ({ move: t.move, status: t.status }));
  return { favoriteMoves: fav, techniques: [...new Map(tech.map((t) => [t.move, t])).values()] };
}
