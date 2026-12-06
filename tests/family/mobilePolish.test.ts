// v1.14.118: Mindful Ohana phone polish. Found by a 320px / 375px audit of the local family app (made-up data):
// 1) the tab bar was a fixed 4-column grid, so with Schedule + Messages on the 5th tab ("Family") wrapped onto a hidden 2nd row;
// 2) text-style buttons ("Show all 8 days") were 19px tall, under the 44px tap size;
// 3) the Family tab showed two cards both titled "Membership & billing" once the read-only summary was on.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync('src/family/family.css', 'utf8');
const polish = css.slice(css.indexOf('v1.14.118: phone polish'));

describe('family app phone polish (v1.14.118)', () => {
  it('the tab bar gives every tab its own column, whatever the tab count', () => {
    expect(polish).toMatch(/\.f-tabs \{ grid-template-columns: none; grid-auto-flow: column; grid-auto-columns: minmax\(0, 1fr\); \}/);
    expect(polish).toMatch(/@media \(min-width: 900px\) \{ \.f-tabs \{ grid-template-columns: none; grid-auto-columns: 140px; \} \}/);
    // the polish block comes after every earlier .f-tabs rule, so it wins
    expect(css.lastIndexOf('repeat(4, 1fr)')).toBeLessThan(css.indexOf('v1.14.118: phone polish'));
    expect(css.lastIndexOf('repeat(4, 140px)')).toBeLessThan(css.indexOf('v1.14.118: phone polish'));
  });
  it('text-style buttons get a 44px tap height', () => {
    expect(polish).toMatch(/button\.f-link \{ min-height: 44px;/);
  });
  it('one "Membership & billing" heading: the change-request card is "Billing changes" when the summary card shows', () => {
    const app = fs.readFileSync('src/family/App.tsx', 'utf8');
    expect(app).toMatch(/<h2>\{config\.value\?\.flags\.showBilling \? 'Billing changes' : 'Membership & billing'\}<\/h2>/);
  });
});
