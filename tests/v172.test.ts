/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { walkInWhenLabel } from '../src/domain/dates';
import { APP_VERSION } from '../src/config';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('v1.7.2 review fixes', () => {
  it('is 1.7.5 (bumped from 1.7.4)', () => {
    expect(APP_VERSION).toBe('1.14.152');
    expect(JSON.parse(read('package.json')).version).toBe('1.14.152');
  });

  it('walk-in labels say (past date) or (today), never today on a past date', () => {
    expect(walkInWhenLabel('2026-11-16', '2026-11-16')).toBe('Mon, Nov 16 (today)');
    expect(walkInWhenLabel('2026-11-12', '2026-11-16')).toBe('Thu, Nov 12 (past date)');
    expect(walkInWhenLabel('2026-11-12', '2026-11-16')).not.toMatch(/today/i);
    const ui = read('src/ui/StudentPicker.tsx');
    expect(ui).toContain('walkInWhenLabel');
    expect(ui).not.toMatch(/to this class today\?/);
  });

  it('Mark attendance completed always asks a final confirm (v1.14.14: the full-screen LOOK UP! check); future dates hide the button', () => {
    const tabs = read('src/ui/Tabs.tsx');
    expect(tabs).toMatch(/>Look Up!</); // v1.14.18: title case (Gabe)
    expect(tabs).toMatch(/Are you sure the following students are not here\?/);
    expect(tabs).toMatch(/Yes, I'm sure\. Mark them absent/);
    expect(tabs).toMatch(/Whoops, cancel/);
    expect(tabs).toMatch(/selectedMode\.value === 'future'\) return null/);
    const mode = read('src/state/rosterMode.ts');
    expect(mode).toMatch(/modeOf\(selectedDate\.value\) === 'future'\) return false/);
  });

  it('toasts sit at the top; i/gear are 44px; date-picker days and arrows are enlarged; info close is labelled', () => {
    const css = read('src/styles/app.css');
    expect(css).toMatch(/\.toast \{[^}]*top: 16px/);
    expect(css).not.toMatch(/\.toast \{[^}]*bottom: calc\(var\(--footer-h\)/);
    expect(css).toMatch(/\.gear \{[^}]*width: 44px; height: 44px/);
    expect(css).toMatch(/datepicker__nav \.icon-btn \{ width: 44px; height: 44px/);
    expect(css).toMatch(/min-height: 44px; height: 44px/);
    expect(read('src/ui/AttendanceViews.tsx')).toMatch(/'Close info'/);
    expect(read('src/ui/StudentCard.tsx')).toMatch(/Planned date: a coach can change it/ /* v1.14.19 (Gabe 9:09 PM): future dates can be changed by a coach */);
    expect(read('src/ui/AttendanceViews.tsx')).toMatch(/use Change student/);
    expect(read('src/ui/AttendanceViews.tsx')).not.toMatch(/change student_linked in Airtable/);
  });

  it('change student confirm is from → to; success toast is Changed to; cards are not re-sorted immediately', () => {
    const ui = read('src/ui/StudentPicker.tsx');
    expect(ui).toMatch(/sp__fromto/);
    expect(ui).toMatch(/currentName\} → \$\{p\.chosen\.name\}/);
    const st = read('src/state/studentPicker.ts');
    expect(st).toMatch(/Changed to \$\{p\.chosen\.name\}/);
    expect(st).toMatch(/pinRosterOrder\(\)/);
    expect(st).toMatch(/name: 'roster'/);
    expect(read('src/state/store.ts')).toMatch(/stickyRosterOrder/);
  });
});
