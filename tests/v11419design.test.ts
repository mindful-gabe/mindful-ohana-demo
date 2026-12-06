// Markup and CSS regression checks for the phone and iPad layouts.
/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(p, 'utf8');
const css = read('src/styles/v11419.css');
const header = read('src/ui/Header.tsx');

describe('v1.14.19 design round 2', () => {
  it('loads last, after the phone and iPad layout files', () => {
    const main = read('src/main.tsx');
    const imports = [...main.matchAll(/import '\.\/styles\/([^']+)'/g)].map((m) => m[1]);
    expect(imports[imports.length - 5]).toBe('v11419.css'); // v1.14.128: + v114128.css last // v1.14.70: then v11470.css (star menu); // v1.14.60: v11460.css, then v1.14.63's v11463.css (photo states) last
  });
  it('1. past-day cells are shaded and identify the restriction to assistive technology', () => {
    expect(read('src/styles/app.css')).toMatch(/\.day--past \{ background: #e7eaee;/);
    expect(header).toContain(', past, coach PIN to edit');
    expect(header).not.toContain('day__lock');
  });
  it('2. date header chevron: an SVG (no text glyph), centred in a flex row', () => {
    expect(header).toMatch(/<ChevronDownIcon size=\{12\} class="chev" \/>/);
    expect(header).not.toContain('⌄</span>');
    expect(read('src/ui/icons.tsx')).toMatch(/export const ChevronDownIcon/);
    expect(css).toMatch(/\.dateheader__sub \{ display: inline-flex; align-items: center;/);
  });
  it('3. footer legend: larger filled dots', () => {
    expect(css).toMatch(/\.legend i \{ width: 15px; height: 15px; flex: 0 0 15px; border-radius: 50%; border: 0; background: #c9c3b6; \}/);
    expect(css).toMatch(/\.legend i\.on \{ background: var\(--green\); \}/);
    expect(css).toMatch(/\.legend i\.absent \{ background: #5c6166; \}/);
  });
  it('4. "Look Up!" is title case and nothing upper-cases it', () => {
    expect(read('src/ui/Tabs.tsx')).toMatch(/class="complete-takeover__look">Look Up!<\/h1>/);
    for (const f of ['v114.css', 'v1130-ipad.css', 'v1128.css', 'phone.css', 'app.css', 'v11419.css']) {
      const s = read(`src/styles/${f}`);
      const rules = s.match(/[^{}]*complete-takeover__look[^{}]*\{[^}]*\}/g) || [];
      for (const r of rules) expect(r, f).not.toMatch(/text-transform:\s*uppercase/);
    }
  });
  it('5. Office tabs: one row that scrolls sideways (never wraps), 44px tall', () => {
    expect(css).toMatch(/\.office__tabs \{ display: flex; flex-wrap: nowrap; overflow-x: auto;/);
    expect(css).toMatch(/\.office__tab \{ min-height: 44px; \}/);
  });
  it('6. 44px targets: class pills, Add student, mode pill, footer buttons, chips, date-picker days, bell + info hit areas', () => {
    for (const re of [/\.tab \{ min-height: 44px; height: 44px; \}/, /\.coach-mode-btn \{ min-height: 44px; \}/, /\.footer \.btn-complete, \.footer \.lf-btn \{ min-height: 44px; min-width: 44px; \}/,
      /\.chip, \.cv-chips \.chip, \.chips--big \.chip \{ min-height: 44px; \}/, /\.day \{ min-width: 44px; \}/, /\.info-btn::before \{[^}]*width: 44px; height: 44px;/,
      /\.msg-bell::before \{[^}]*inset: auto; left: 50%; top: 50%; width: 44px; height: 44px;/, /\.topbar \.msg-bell, \.topbar \.coach-menu__btn \{ width: 44px; height: 44px;/]) expect(css).toMatch(re);
  });
  it("phone class row: 48px for 44px pills; the Add button no longer takes the class names' space", () => {
    expect(css).toMatch(/\.tabsrow \{ height: 48px;/);
    expect(css).toMatch(/\.tabsrow \.tabsrow__right \{ flex: 0 0 auto; \}/);
  });
  it('v1.14.20: status toasts let a swipe or tap through to the date header under them', () => {
    expect(css).toMatch(/\.toast\[role="status"\] \{ pointer-events: none; \}/);
  });
  it('v1.14.21 design review of the v1.14.19 screens: class pills hug, camera on the photo, bottom padding, phone Left-behind label, two-line names, no empty stats', () => {
    expect(css).toMatch(/\.tabsrow \.tabs \{ flex: 0 1 auto; \}/);
    expect(css).toMatch(/\.grid \.card \.card__photowrap \.card__camera--photo \{ position: absolute; left: 6px; bottom: 6px;/);
    expect(css).toMatch(/padding-bottom: calc\(var\(--footer-live-h, calc\(56px \+ env\(safe-area-inset-bottom\)\)\) \+ 40px\)/);
    expect(css).toMatch(/\.lf-btn__short \{ display: inline;/);
    expect(css).toMatch(/\.grid \.card \.card__name \{ white-space: normal; display: -webkit-box; -webkit-line-clamp: 2;/);
    expect(read('src/ui/CardRates.tsx')).toMatch(/if \(none\(rates\?\.thisClass\) && none\(rates\?\.allClasses\)\) return null;/);
    expect(read('src/ui/LostFound.tsx')).toMatch(/<span class="lf-btn__short" aria-hidden="true">Left-behind<\/span>/);
  });
  it('v1.14.22: the "Are you sure?" sheet dims the screen behind it', () => {
    expect(css).toMatch(/\.mark-change-wrap \{ position: fixed; inset: 0; background: rgba\(10, 20, 35, 0\.45\); \}/);
  });
});
