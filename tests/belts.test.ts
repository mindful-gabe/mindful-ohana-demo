// Belt system: config data + pure render functions, checked against every row of
// the read-only Airtable Ranks export (tests/fixtures/ranks-readonly-export.json).
import { describe, expect, it } from 'vitest';
import ranks from './fixtures/ranks-readonly-export.json';
import { gymConfig, validateGymConfig, GYMS } from '../src/config/gymConfig';
import { beltShapes, findBelt, parseRankName, resolveBelt, splitRankText } from '../src/domain/belt';

const belts = gymConfig.beltSystem;

interface RankRow {
  order: number | null;
  belt: string | null;
  stripes: string | null;
  name: string;
}
const rows = ranks as RankRow[];

/** What the structured export columns say the rank is. */
function expected(r: RankRow): { beltKey: string; count: number; color: string | null } | null {
  if (!r.belt || !/belt/i.test(r.belt) || r.stripes === null || !/^\d/.test(r.stripes)) return null;
  const key = r.belt.toLowerCase().replace(/^solid\s+/, '').replace(/\s+belt$/, '');
  const [n, color] = r.stripes.split(' ');
  return { beltKey: key, count: Number(n), color: color ? color.toLowerCase() : null };
}

/** The UI field is long_rank_name_belt_color_first ("Yellow-Black Belt, 3 Red Stripes"). */
function beltColorFirst(r: RankRow): string {
  const [n, color] = (r.stripes ?? '').split(' ');
  const plural = n === '1' ? 'Stripe' : 'Stripes';
  return `${r.belt}, ${n}${color ? ` ${color}` : ''} ${plural}`;
}

describe('Ranks export: every row parses and renders without errors', () => {
  it('has the rows we expect', () => {
    expect(rows.length).toBe(118);
    expect(rows.filter((r) => expected(r)).length).toBe(115);
  });

  for (const r of rows) {
    const exp = expected(r);
    const label = JSON.stringify(r.name);
    it(`${label}`, () => {
      for (const text of exp ? [r.name, beltColorFirst(r)] : [r.name]) {
        const parsed = parseRankName(text, belts);
        const render = resolveBelt(text, belts);
        if (!exp) {
          // Placeholder rows ("NA Stripe, NA", " Stripe, ", "To Be Confirmed…") draw nothing.
          expect(parsed).toBeNull();
          expect(render).toBeNull();
          continue;
        }
        expect(parsed).not.toBeNull();
        expect(parsed!.beltKey).toBe(exp.beltKey);
        expect(parsed!.count).toBe(exp.count);
        if (exp.color) expect(parsed!.stripeColor).toBe(exp.color);
        const belt = findBelt(belts, exp.beltKey)!;
        // Every named stripe color is in that belt's configured cycle, except the one known
        // mismatch: the Ranks table ends Yellow-Black in Blue, Gabe's rule (v1.3) ends it in Orange.
        if (exp.color) {
          if (exp.beltKey === 'yellow-black' && exp.color === 'blue') expect(belt.stripeCycle).not.toContain('blue');
          else expect(belt.stripeCycle).toContain(exp.color);
        }
        expect(render).not.toBeNull();
        expect(render!.slots.filter((s) => s === parsed!.stripeColor).length).toBeGreaterThanOrEqual(exp.count);
        const { shapes } = beltShapes(render!, belts.geometry);
        expect(shapes.filter((s) => s.part === 'stripe')).toHaveLength(render!.slotHex.filter(Boolean).length);
        for (const sh of shapes) expect(sh.fill).toMatch(/^#[0-9A-F]{6}$|^none$/i);
        expect(splitRankText(text)?.headline.toLowerCase()).toContain('belt');
      }
    });
  }
});

describe('kids belts past Gray-Black', () => {
  const cyc = (k: string) => findBelt(belts, k)!;
  it('every kids color group follows the grey-belt pattern (4 white, 4 red, 4 of a color)', () => {
    expect(cyc('white').stripeCycle).toEqual(['yellow', 'white', 'red', 'gray']);
    expect(cyc('gray-white').stripeCycle).toEqual(['white', 'red', 'gray']);
    expect(cyc('gray').stripeCycle).toEqual(['white', 'red', 'gray']);
    expect(cyc('gray-black').stripeCycle).toEqual(['white', 'red', 'yellow']);
    expect(cyc('yellow-white').stripeCycle).toEqual(['white', 'red', 'yellow']);
    expect(cyc('yellow').stripeCycle).toEqual(['white', 'red', 'yellow']);
    expect(cyc('yellow-black').stripeCycle).toEqual(['white', 'red', 'orange']);
    expect(cyc('orange-white').stripeCycle).toEqual(['white', 'red', 'orange']);
    expect(cyc('orange').stripeCycle).toEqual(['white', 'red', 'orange']);
    expect(cyc('orange-black').stripeCycle).toEqual(['white', 'red', 'green']);
    expect(cyc('green-white').stripeCycle).toEqual(['white', 'red', 'green']);
    expect(cyc('green').stripeCycle).toEqual(['white', 'red', 'green']);
    expect(cyc('green-black').stripeCycle).toEqual(['white', 'red', 'blue']);
  });
  it('records confirmed belt cycles without pending or assumed rules', () => {
    expect(belts.belts.filter((b) => b.toConfirm).map((b) => b.key)).toEqual([]);
    for (const b of belts.belts) expect(b).not.toHaveProperty('assumed');
    expect(cyc('yellow-black').source).toMatch(/confirmed/i);
    expect(cyc('green-black').source).toMatch(/confirmed/i);
  });
  it('the kids order runs White → … → Green-Black → adult Blue', () => {
    const order: string[] = [];
    let k: string | null = 'white';
    while (k && order.length < 30) {
      order.push(k);
      k = findBelt(belts, k)!.next;
    }
    expect(order).toEqual([
      'white', 'gray-white', 'gray', 'gray-black', 'yellow-white', 'yellow', 'yellow-black',
      'orange-white', 'orange', 'orange-black', 'green-white', 'green', 'green-black', 'blue', 'purple', 'brown', 'black',
    ]);
  });
  it('renders tip-first replacement on the new belts', () => {
    expect(resolveBelt('Yellow-Black Belt, 3 Red Stripes', belts)!.slots).toEqual(['red', 'red', 'red', 'white']);
    expect(resolveBelt('Yellow-Black Belt, 1 Orange Stripe', belts)!.slots).toEqual(['orange', 'red', 'red', 'red']);
    // The Ranks table's Blue on Yellow-Black (not in Gabe's cycle) still draws, in the last position.
    expect(resolveBelt('Yellow-Black Belt, 1 Blue Stripe', belts)!.slots).toEqual(['blue', 'red', 'red', 'red']);
    expect(resolveBelt('Orange-Black Belt, 2 Green Stripes', belts)!.slots).toEqual(['green', 'green', 'red', 'red']);
    expect(resolveBelt('Green-Black Belt, 3 Blue Stripes', belts)!.slots).toEqual(['blue', 'blue', 'blue', 'red']);
    expect(resolveBelt('Solid Yellow Belt, 2 Yellow Stripes', belts)!.slots).toEqual(['yellow', 'yellow', 'red', 'red']);
    expect(resolveBelt('0 Stripe, Gray-Black Belt', belts)!.slots).toEqual([null, null, null, null]);
    expect(resolveBelt('Green-Black Belt, 4 Blue Stripes', belts)!.slotHex).toEqual(Array(4).fill(belts.stripeColors.blue));
    const yb = resolveBelt('Yellow-Black Belt, 0 Stripes', belts)!;
    expect(yb.body).toBe(belts.bodyColors.yellow);
    expect(yb.center).toBe(belts.centerColors.black);
    expect(resolveBelt('Orange-White Belt, 2 Orange Stripes', belts)!.slots).toEqual(['orange', 'orange', 'red', 'red']);
  });
  it('config still validates', () => {
    expect(validateGymConfig(GYMS.mima)).toEqual([]);
  });
});
