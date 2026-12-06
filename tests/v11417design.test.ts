// v1.14.17 design-review batch (Claude Bot: Gemini review + 72 sample-data screenshots of v1.14.15). CSS / markup checks; the
// layout itself was measured in the browser against the sample-data harness (header 48px + class row = 88px, footer 56px,
// 8 cards on screen at 390x844 and 375x667).
/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(p, 'utf8');
const phone = read('src/styles/v1128.css');
const all = read('src/styles/v1130-ipad.css');
const phoneBlock = phone.slice(phone.indexOf('v1.14.17 design review'));
const allBlock = all.slice(all.indexOf('v1.14.17 design review'));

describe('v1.14.17 phone (390 wide)', () => {
  it('1. header: one 40px grid row (logo, date, mode, present, menu, bell + sync dot); Add student moves to the class row', () => {
    expect(phoneBlock).toMatch(/grid-template-rows: 40px; grid-template-areas: "brand date coach present menu bell"/);
    expect(phoneBlock).toMatch(/\.topbar \.brand--mima \.brand-wordmark \{ display: none; \}/);
    expect(phoneBlock).toMatch(/\.topbar \.count-stack__row \{ display: contents; \}/);
    expect(phoneBlock).toMatch(/\.topbar \.btn-add-student[^{]*\{ display: none !important; \}/);
    expect(phoneBlock).toMatch(/\.tabsrow__add-phone \{ display: inline-flex;/);
    expect(phone).toMatch(/^\.tabsrow__add-phone \{ display: none; \}/m); // iPad: unchanged
    const tabs = read('src/ui/Tabs.tsx');
    expect(tabs).toMatch(/<span class="tabsrow__add-phone">\s*<AddStudentButton \/>/);
    const header = read('src/ui/Header.tsx');
    expect(header).toMatch(/<span class="present-box__of"> of <\/span>/); // text still reads "2 of 5 present"
  });
  it('1. footer at most 56px (+ safe area), and the roster keeps clear of its live height', () => {
    expect(phoneBlock).toMatch(/max-height: calc\(56px \+ env\(safe-area-inset-bottom\)\)/);
    expect(phoneBlock).toMatch(/padding-bottom: calc\(var\(--footer-live-h/);
    expect(read('src/ui/Footer.tsx')).toMatch(/setProperty\('--footer-live-h'/);
  });
  it('2. Purchase window: categories above the items in one scrollable row; full-width item rows', () => {
    expect(phoneBlock).toMatch(/\.store__body \{ grid-template-columns: minmax\(0, 1fr\); grid-template-rows: auto minmax\(0, 1fr\); \}/);
    expect(phoneBlock).toMatch(/\.store__nav \{ flex-direction: row; overflow-x: auto;/);
    expect(phoneBlock).toMatch(/\.store__item \.store__price, \.store__item \.store__soon \{ flex: 0 0 auto; \}/);
  });
  it('3. Student details sections: a 3-across segmented control with 44px targets', () => {
    expect(phoneBlock).toMatch(/\.cv-nav \{ display: grid !important; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
    expect(phoneBlock).toMatch(/\.cv-nav \.cv-nav__item \{ min-height: 44px;/);
  });
});

describe('v1.14.17 all sizes / iPad', () => {
  it('4. star, eye and camera get a 44x44 hit area (the icon stays small)', () => {
    expect(allBlock).toMatch(/\.card__rate::after, \.card__star::after, \.card__eye::after, \.photo-cam::after \{[^}]*width: 44px; height: 44px;/);
  });
  it('6. the end-of-day banner sits above the footer however tall it is', () => {
    expect(allBlock).toMatch(/\.eod-banner \{ bottom: max\(132px, calc\(var\(--footer-live-h, 64px\) \+ 16px\)\); \}/);
  });
  it('7. LOOK UP!: "Yes, I\'m sure" is the bigger primary button (72px), cancel smaller (56px)', () => {
    expect(allBlock).toMatch(/\.complete-takeover__yes \{ min-height: 72px;/);
    expect(allBlock).toMatch(/\.complete-takeover__cancel \{ min-height: 56px;/);
  });
  it('8. Office "Airtable had more ..." is a compact inline warning (not the red strip); tabs on one scrollable row', () => {
    for (const f of ['Office', 'Memberships', 'Retention', 'WalkIns', 'Promotions']) {
      const src = read(`src/ui/${f}.tsx`);
      expect(src, f).not.toMatch(/office__error">Airtable had more/);
      expect(src, f).toMatch(/office__warn" role="status">Airtable had more/);
    }
    expect(allBlock).toMatch(/\.office__warn \{[^}]*display: inline-flex;/);
    expect(allBlock).toMatch(/\.office__tabs \{ flex-wrap: nowrap; overflow-x: auto;/);
  });
  it('9. empty states centred with an 18px bold headline', () => {
    expect(allBlock).toMatch(/\.office__empty, \.msg-empty \{ text-align: center; font-size: 18px; font-weight: 700;/);
  });
  it('10. App feedback textarea at least 120px tall', () => {
    expect(read('src/ui/FeedbackSheet.tsx')).toMatch(/class="textarea ptext__text feedback__text"/);
    expect(allBlock).toMatch(/\.feedback__text \{ min-height: 120px; \}/);
  });
  it('11. iPad landscape: Promotions / Check-ins / long lists are an ~800px centred column', () => {
    expect(allBlock).toMatch(/@media \(min-width: 900px\) \{[^}]*max-width: 800px; margin-left: auto; margin-right: auto;/);
  });
  it('12. coach menu is as wide as its longest label, inside the screen', () => {
    expect(allBlock).toMatch(/\.coach-menu__list \{ width: max-content; min-width: 220px; max-width: calc\(100vw - 16px\); \}/);
  });
});
