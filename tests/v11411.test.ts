// v1.14.11 (Gabe, top priority): crisp header in the installed iPhone app.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(p, 'utf8');
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');

describe('v1.14.11 header bar', () => {
  const css = noComments(read('src/styles/v11411.css'));
  it('the roster header is an opaque sticky bar touching the top, with the status-bar inset inside it', () => {
    const rule = /\.app > \.topbar \{([^}]*)\}/.exec(css)![1];
    expect(rule).toMatch(/position: sticky/);
    expect(rule).toMatch(/top: 0/);
    expect(rule).toMatch(/background: var\(--bg/);
    expect(rule).toMatch(/border-top: env\(safe-area-inset-top, 0px\) solid var\(--bg/);
  });
  it('the body gap moves into the bar (no double gap) and the old pseudo band is off where the bar exists', () => {
    expect(css).toMatch(/body:has\(\.app > \.topbar\) \{ padding-top: 0; \}/);
    expect(css).toMatch(/body:has\(\.app > \.topbar\)::before \{ display: none; \}/);
  });
  it('toasts sit below the status bar', () => {
    expect(css).toMatch(/\.toast \{ top: calc\(env\(safe-area-inset-top, 0px\) \+ 16px\); \}/);
  });
  it('nothing in the app CSS blurs, and no standalone-only rules exist', () => {
    for (const f of ['app.css', 'v114.css', 'v1128.css', 'v1130-ipad.css', 'v11410.css', 'v11411.css', 'phone.css', 'v1120.css', 'v175.css', 'v190.css']) {
      const c = noComments(read(`src/styles/${f}`));
      expect(c, f).not.toMatch(/backdrop-filter|blur\(|display-mode/);
    }
    expect(read('index.html')).toMatch(/apple-mobile-web-app-status-bar-style" content="default"/);
  });
  it('loaded after the card / layout files that set the header', () => {
    const main = read('src/main.tsx');
    expect(main.indexOf('./styles/v11411.css')).toBeGreaterThan(main.indexOf('./styles/v11410.css'));
  });
});
