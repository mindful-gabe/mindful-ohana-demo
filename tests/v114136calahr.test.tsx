/** @vitest-environment happy-dom */
// v1.14.136 (CALAHR on TEST 1.14.128, items 4-6): (4) one start date for "Member since", the roster's: Gabe's details said
// "Attending for 9 months (since Feb 2026)" while his card said "Member since 2018"; (5) bigger Coach Mode card text on the iPad;
// (6) room under the share picker's search box. Made-up rows.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tenureStartFor } from '../src/domain/roster';

describe('(4) one tenure source', () => {
  it('the head coach / staff use the configured start; students the roster start; the details read only as a fallback', () => {
    // Gabe is the configured head coach (Aug 2018), whatever the details' own read says
    expect(tenureStartFor({ role: 'student', studentName: 'Gabe', startedOn: '2026-02-10' }, '2026-02-10')?.slice(0, 4)).toBe('2018');
    expect(tenureStartFor({ role: 'coach', studentName: 'Coach Gabe', startedOn: null }, '2026-02-10')?.slice(0, 4)).toBe('2018');
    expect(tenureStartFor({ role: 'student', studentName: 'Lani Demo', startedOn: '2024-08-15' }, '2025-01-01')).toBe('2024-08-15');
    expect(tenureStartFor({ role: 'student', studentName: 'Lani Demo', startedOn: null }, '2025-01-01T00:00:00Z')).toBe('2025-01-01');
    expect(tenureStartFor({ role: 'student', studentName: 'Lani Demo', startedOn: null }, null)).toBeNull();
  });
  it('the card and every details view use it, with the roster words', () => {
    expect(fs.readFileSync('src/ui/StudentCard.tsx', 'utf8')).toMatch(/const tenureStart = tenureStartFor\(row\);/);
    const views = fs.readFileSync('src/ui/AttendanceViews.tsx', 'utf8');
    expect(views.match(/tenureStartFor\(row, data\?\.startedAttending\)/g)?.length).toBeGreaterThanOrEqual(4);
    expect(views).toMatch(/const line = memberSinceLine\(start, today\.value\);/);
    expect(fs.readFileSync('src/ui/StudentSection.tsx', 'utf8')).toMatch(/const start = tenureStartFor\(row, data\?\.startedAttending\); return start \? memberSinceLine\(start, today\.value\)/);
  });
});

describe('(5) and (6) styles', () => {
  it('Coach Mode card text is bigger on the iPad; the share search box has room under it', () => {
    const css = fs.readFileSync('src/styles/v114128.css', 'utf8');
    const ipad = css.slice(css.indexOf('@media (min-width: 601px) and (min-height: 501px)'));
    expect(ipad).toMatch(/\.tenure, \.card__row \.tenure \{ height: 26px; font-size: 14px;/);
    expect(ipad).toMatch(/\.card__sub \{ font-size: 13px; \}/);
    expect(css).toMatch(/\.share-search \{ display: flex; flex-direction: column; gap: 6px; margin: 0 0 16px;/);
    expect(fs.readFileSync('src/ui/GuardianSharePicker.tsx', 'utf8')).toMatch(/<label class="share-search">/);
  });
});
