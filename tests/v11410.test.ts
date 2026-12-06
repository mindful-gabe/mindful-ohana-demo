// v1.14.10 (Gabe, iPhone screenshot of LIVE v1.14.5): crisp top, 8 cards with bigger photos on a phone screen, and
// "Connected for ..." for everyone.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tenureLine, tenureLineShort } from '../src/domain/tenure';

const read = (p: string) => readFileSync(p, 'utf8');

describe('v1.14.10 tenure: "Connected for" for everyone', () => {
  it('the same words for head coach, coach, assistant, junior assistant and student; short form for phones', () => {
    for (const role of ['coach', 'assistant', 'junior_assistant', 'student'])
      expect(tenureLine({ role, start: '2022-07-01', today: '2026-11-19' })).toBe('Member since 2022 (4 yrs, 4 mos)');
    expect(tenureLine({ role: 'coach', headCoach: true, start: '2018-08-01', today: '2026-08-15' })).toBe('Member since 2018 (8 yrs)');
    expect(tenureLineShort({ start: '2022-07-01', today: '2026-11-19' })).toBe('Member since 2022 (4y, 4mo)');
    expect(tenureLineShort({ start: '2026-11-18', today: '2026-11-19' })).toBe('New member');
    expect(tenureLine({ role: 'student', start: null, today: '2026-11-19' })).toBeNull(); // never made up
  });
  it('the role badges are untouched (the card still renders the badge from the attendance detail)', () => {
    const card = read('src/ui/StudentCard.tsx');
    expect(card).toContain('const badge = cardBadge(row)');
    expect(card).toContain('class={`badge${');
    expect(card).toContain('{badge.label}');
  });
});

describe('v1.14.10 crisp top', () => {
  it('theme-color is the page background (light blue), not the old cream, everywhere it is set', () => {
    const bg = /--bg:\s*(#[0-9A-Fa-f]{6})/.exec(read('src/styles/app.css'))![1].toLowerCase();
    expect(bg).toBe('#e9f5ff');
    expect(read('index.html')).toMatch(new RegExp(`<meta name="theme-color" content="${bg}" />`, 'i'));
    const studio = JSON.parse(read('src/config/gyms/mima.studio.json'));
    expect(studio.branding.colors.themeColor.toLowerCase()).toBe(bg);
    expect(studio.branding.pwa.backgroundColor.toLowerCase()).toBe(bg);
    expect(read('vite.config.ts')).toMatch(/theme: '<meta name="theme-color" content="#E9F5FF" \/>'/);
    for (const f of ['index.html', 'vite.config.ts', 'src/config/gyms/mima.studio.json']) expect(read(f)).not.toMatch(/f3f0e9/i);
  });
  it('an opaque band in the page colour covers exactly the status-bar strip; no blur anywhere in the app CSS', () => {
    const css = read('src/styles/v11410.css');
    const rule = /body::before\s*\{([^}]*)\}/.exec(css)![1];
    expect(rule).toMatch(/position:\s*fixed/);
    expect(rule).toMatch(/height:\s*env\(safe-area-inset-top, 0px\)/);
    expect(rule).toMatch(/background:\s*var\(--bg/);
    expect(rule).toMatch(/pointer-events:\s*none/);
    expect(read('src/main.tsx')).toMatch(/import '\.\/styles\/v11410\.css'/);
    for (const f of ['app.css', 'v114.css', 'v1128.css', 'v1130-ipad.css', 'v11410.css', 'phone.css', 'v1120.css']) expect(read(`src/styles/${f}`).replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/backdrop-filter|blur\(/);
  });
});

describe('v1.14.10 phone cards', () => {
  const css = read('src/styles/v1128.css');
  const block = css.slice(css.indexOf('v1.14.10'));
  it('phones only; photo square when it fits, else limited by the screen height (minus the iPhone safe areas)', () => {
    expect(block).toMatch(/@media \(max-width: 600px\)/);
    expect(block).toMatch(/aspect-ratio: 1 \/ 1 !important/);
    expect(block).toMatch(/max-height: calc\(\(100svh - var\(--k\) - env\(safe-area-inset-top\) - env\(safe-area-inset-bottom\)\) \/ 3\)/);
    expect(block).toMatch(/max-height: calc\(\(100vh - var\(--k\)/); // fallback for older Safari without svh
  });
  it('one line each for name and tenure; the short tenure on phones; the camera moves onto the photo', () => {
    expect(block).toMatch(/\.card__name \{[^}]*white-space: nowrap/);
    expect(block).toMatch(/\.card__tenure-long \{ display: none; \}/);
    expect(block).toMatch(/\.card__tenure-short \{ display: inline; \}/);
    expect(block).toMatch(/\.card__camera \{ position: absolute;/);
    expect(read('src/styles/v114.css')).toMatch(/\.card__tenure-short \{ display: none; \}/); // iPad: long form
  });
});
