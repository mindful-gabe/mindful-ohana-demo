// Rank → belt rendering. Pure functions over the gym's belt system (config
// data), so another gym's ranks are a JSON change, not a code change.
//
//   parseRankName("Gray-White Belt, 4 Red Stripes", system)
//     → { beltKey: "gray-white", stripeColor: "red", count: 4, named: true }
//   beltSlots({ cycle, stripeColor, count })
//     → 4 slots from the TIP inward: the first `count` are the current cycle color,
//       the rest are the previous cycle color (or empty if there is none).
//   resolveBelt(rank, system) → colors for tip/body/center/rank bar + slot colors
//   beltShapes(render, geometry) → rectangles in a 1000-wide box (IBJJF proportions)
import type { BeltDef, BeltGeometry, BeltSystem, StripeColor } from '../config/gymConfig';

export interface ParsedRank {
  beltKey: string;
  stripeColor: StripeColor;
  count: number;
  /** True when the rank name says the stripe color ("4 Red Stripes"). */
  named: boolean;
}

const WORD_NUM: Record<string, number> = { zero: 0, no: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

function normalize(text: string): string {
  return text.toLowerCase().replace(/grey/g, 'gray').replace(/\s+/g, ' ').trim();
}

export function findBelt(system: BeltSystem, key: string): BeltDef | undefined {
  return system.belts.find((b) => b.key === key);
}

/**
 * Parse a rank name into belt + stripes. Handles both live formats:
 *   long_rank_name_belt_color_first  "Yellow-Black Belt, 3 Red Stripes", "Purple Belt, 0 Stripes"
 *   Ranks long rank name             "3 Red Stripe, Yellow-Black Belt", "0 Stripe, Solid Gray Belt"
 * plus "Grey/White", "Solid Yellow Belt", and "Black Belt - 2nd Degree".
 * Returns null (never throws) for placeholder rows such as "NA Stripe, NA" or " Stripe, ".
 */
export function parseRankName(rank: string | null | undefined, system: BeltSystem): ParsedRank | null {
  if (!rank || !rank.trim()) return null;
  const t = normalize(rank);

  // The belt is the one or two color words right before "belt" ("solid gray belt", "gray-white belt", "grey/black belt").
  const m = /(?:\bsolid\s+)?\b([a-z]+(?:\s*[/\s-]\s*[a-z]+)?)\s+belt\b/.exec(t);
  if (!m) return null;
  const phrase = m[1].replace(/\s*[/\s-]\s*/g, '-');
  let belt = findBelt(system, phrase);
  if (!belt) {
    // "kids gray" → "gray": try the last word, then any belt key inside the phrase (longest first).
    const words = phrase.split('-');
    belt =
      findBelt(system, words[words.length - 1]) ??
      [...system.belts].sort((a, b) => b.key.length - a.key.length).find((b) => new RegExp(`(^|-)${b.key}($|-)`).test(phrase));
  }
  if (!belt) return null;

  // Stripes anywhere outside the belt phrase.
  const rest = (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).trim();
  const colorWords = Object.keys(system.stripeColors).join('|');
  const re = new RegExp(`\\b(\\d+|zero|no|one|two|three|four|five|six)\\s+(?:(${colorWords})\\s+)?stripes?\\b`);
  const degree = /\b(\d+)(?:st|nd|rd|th)?\s+degrees?\b/;
  let count = 0;
  let color: string | undefined;
  const s = re.exec(rest);
  if (s) {
    count = /^\d+$/.test(s[1]) ? parseInt(s[1], 10) : WORD_NUM[s[1]];
    color = s[2];
  } else {
    const d = degree.exec(rest);
    if (d) count = parseInt(d[1], 10);
  }
  count = Math.max(0, Math.min(system.geometry.slots, count));
  return {
    beltKey: belt.key,
    stripeColor: color ?? system.unnamedStripeColor,
    count,
    named: !!color,
  };
}

/**
 * Tip-first replacement (Gabe). Slots are numbered from the tip.
 * Example: cycle [yellow, white, red, gray], 1 white → [white, yellow, yellow, yellow].
 * A color that is not in the belt's cycle (the Ranks table's "Yellow-Black Belt, 2 Blue
 * Stripes", where Gabe's cycle ends in orange) takes the cycle's last position, so the
 * slots behind it show the second-to-last color: [blue, blue, red, red].
 */
export function beltSlots(input: {
  cycle: StripeColor[] | null;
  stripeColor: StripeColor;
  count: number;
  slots?: number;
}): (StripeColor | null)[] {
  const n = input.slots ?? 4;
  const cycle = input.cycle;
  let idx = cycle ? cycle.indexOf(input.stripeColor) : -1;
  if (cycle && idx < 0 && cycle.length > 1) idx = cycle.length - 1;
  const previous = idx > 0 && cycle ? cycle[idx - 1] : null;
  return Array.from({ length: n }, (_, i) => (i < input.count ? input.stripeColor : previous));
}

export interface BeltRender {
  beltKey: string;
  label: string;
  body: string;
  center: string | null;
  rankBar: string;
  /** Stripe color keys per slot, from the tip. */
  slots: (StripeColor | null)[];
  /** Hex per slot (null = empty). */
  slotHex: (string | null)[];
  bodyEdge: string | null;
  stripeEdge: (string | null)[];
}

export function resolveBelt(rank: string | null | undefined, system: BeltSystem): BeltRender | null {
  const parsed = parseRankName(rank, system);
  if (!parsed) return null;
  const belt = findBelt(system, parsed.beltKey)!;
  // A rank name without a stripe color is adult style: plain stripes, no earlier cycle.
  const cycle = parsed.named ? belt.stripeCycle : [parsed.stripeColor];
  const slots = beltSlots({ cycle, stripeColor: parsed.stripeColor, count: parsed.count, slots: system.geometry.slots });
  return {
    beltKey: belt.key,
    label: belt.label,
    body: system.bodyColors[belt.body],
    center: belt.center ? system.centerColors[belt.center] : null,
    rankBar: system.rankBarColors[belt.rankBar ?? 'black'],
    slots,
    slotHex: slots.map((s) => (s ? system.stripeColors[s] ?? null : null)),
    bodyEdge: system.edges.lightBodies.includes(belt.body) ? system.edges.lightBodyEdge : null,
    stripeEdge: slots.map((s) => (s && system.edges.edgedStripes.includes(s) ? system.edges.stripeEdge : null)),
  };
}

/**
 * The spoken name of the belt as drawn, in the Ranks table's naming ("Gray Belt", "Gray Belt, 1 White Stripe",
 * "White Belt, 4 Gray Stripes"). Built from the same parse resolveBelt draws from, so spellings that draw the same
 * belt ("Grey Belt" / "Gray Belt") read the same. null when no belt is drawn.
 */
export function beltSpokenName(rank: string | null | undefined, system: BeltSystem): string | null {
  const render = resolveBelt(rank, system);
  const parsed = render && parseRankName(rank, system);
  if (!render || !parsed) return null;
  const name = `${render.label} Belt`;
  if (!parsed.count) return name;
  const color = parsed.stripeColor.replace(/(^|-)([a-z])/g, (_, sep: string, c: string) => sep + c.toUpperCase());
  return `${name}, ${parsed.count} ${color} Stripe${parsed.count === 1 ? '' : 's'}`;
}

export interface BeltShape {
  part: 'tip' | 'body' | 'center' | 'rankBar' | 'stripe' | 'outline';
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
  stroke?: string;
  slot?: number;
}

export const BELT_BOX_WIDTH = 1000;

/**
 * Lay the belt out in a 1000-wide box using the IBJJF Annex I ratios:
 * height 21.9% of width; tip 11.2%, rank bar 59.3%, body 29.4%; each stripe
 * 9.8% of the rank bar; two-tone center stripe 28% of the height, centered.
 * Four stripe slots are spaced evenly along the bar, slot 0 nearest the tip.
 */
export function beltShapes(r: BeltRender, g: BeltGeometry): { width: number; height: number; shapes: BeltShape[] } {
  const W = BELT_BOX_WIDTH;
  const H = W * g.heightOfWidth;
  const tipW = W * g.tipOfWidth;
  const barW = W * g.rankBarOfWidth;
  const barX = tipW;
  const bodyX = tipW + barW;
  const bodyW = W - bodyX;
  const shapes: BeltShape[] = [
    { part: 'tip', x: 0, y: 0, w: tipW, h: H, fill: r.body },
    { part: 'body', x: bodyX, y: 0, w: bodyW, h: H, fill: r.body },
  ];
  if (r.center) {
    const ch = H * g.centerStripeOfHeight;
    const cy = (H - ch) / 2;
    shapes.push({ part: 'center', x: 0, y: cy, w: tipW, h: ch, fill: r.center });
    shapes.push({ part: 'center', x: bodyX, y: cy, w: bodyW, h: ch, fill: r.center });
  }
  shapes.push({ part: 'rankBar', x: barX, y: 0, w: barW, h: H, fill: r.rankBar });
  const sw = barW * g.stripeOfRankBar;
  const gap = (barW - g.slots * sw) / (g.slots + 1);
  r.slotHex.forEach((hex, i) => {
    if (!hex) return;
    shapes.push({
      part: 'stripe',
      slot: i,
      x: barX + gap + i * (sw + gap),
      y: 0,
      w: sw,
      h: H,
      fill: hex,
      stroke: r.stripeEdge[i] ?? undefined,
    });
  });
  if (r.bodyEdge) shapes.push({ part: 'outline', x: 0, y: 0, w: W, h: H, fill: 'none', stroke: r.bodyEdge });
  return { width: W, height: H, shapes };
}

/** Split a rank label into the belt headline and the rest, for display (either name format). */
export function splitRankText(rank: string | null | undefined): { headline: string; sub?: string } | null {
  if (!rank || !rank.trim()) return null;
  const text = rank.trim();
  const m = /((?:solid\s+)?[a-z]+(?:\s*[/\s-]\s*[a-z]+)?\s+belt)\b/i.exec(text);
  if (!m) return { headline: text };
  const sub = (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)).replace(/^[\s,–—:·|-]+|[\s,–—:·|-]+$/g, '').trim();
  return { headline: m[1].trim(), sub: sub || undefined };
}

/**
 * v1.9.0: one number for "how high is this rank", for sorting roster cards highest first.
 * Belt position in the gym's belt list (kids belts first, then adult Blue → Black; the config order IS the
 * progression), then stripes: the stripe color's place in that belt's earned-in-order cycle, times the slot count,
 * plus the count. "Yellow Belt, 3 Red Stripes" outranks "Yellow Belt, 4 White Stripes". Unknown rank -> -1.
 */
export function rankScore(rank: string | null | undefined, system: BeltSystem): number {
  const p = parseRankName(rank, system);
  if (!p) return -1;
  const beltIdx = system.belts.findIndex((b) => b.key === p.beltKey);
  if (beltIdx < 0) return -1;
  const belt = system.belts[beltIdx];
  const slots = system.geometry.slots || 4;
  const cycle = belt.stripeCycle ?? [];
  const colorIdx = p.named ? Math.max(0, cycle.indexOf(p.stripeColor)) : 0;
  const stripeScore = p.count === 0 ? 0 : colorIdx * slots + p.count;
  return beltIdx * 1000 + stripeScore;
}
