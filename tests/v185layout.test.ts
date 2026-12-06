// v1.8.5 (Gabe, 17 Nov 4:38 PM HST, approved): 2⅓ rows of roster cards on the 11-inch iPad; "Mark attendance
// completed" in the footer bar (its separate strip is gone). Measured in a browser at 1180x820 and 1194x834:
// Student mode ~2.6 rows, Coach mode ~2.4 rows above the footer (cards 220px tall, was 293px).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('v1.8.5 roster layout', () => {
  it('the button is in the footer, not in a strip above it', () => {
    expect(read('src/ui/RosterScreen.tsx')).not.toMatch(/<CompleteBar \/>/);
    expect(read('src/ui/Footer.tsx')).toMatch(/<CompleteBar \/>/);
    const css = read('src/styles/v175.css');
    expect(css).toMatch(/\.footer \.complete-bar \.btn-complete--big \{ height: 44px;/);
    expect(css).toMatch(/--footer-h: 56px/);
  });
  it('compact cards: 3:2 photo, one row for rates / count / icons, 44px tap areas', () => {
    const css = read('src/styles/v175.css');
    expect(css).toMatch(/\.card__photo \{ aspect-ratio: 3 \/ 2; \}/);
    expect(css).toMatch(/\.card__icons \.gear::before \{ content: ''; position: absolute; inset: -6px;/); // 32 + 2*6 = 44
    expect(read('src/ui/StudentCard.tsx')).toMatch(/class="card__row"/);
  });
});
