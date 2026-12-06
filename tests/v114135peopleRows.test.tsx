/** @vitest-environment happy-dom */
// v1.14.135 (CALAHR on TEST 1.14.128, items 2 + 3): Belt check uses the same person row and card as "We miss you" and its badge
// counts the cards shown; the Add student search shows the shared person row (photo, belt, Member since) instead of the belt as
// text; a planned date says "Add to the planned class". Made-up data.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { studentToPick, PICK_START_FIELDS, STU } from '../server/mapping.mjs';

describe('server: the picker search carries rank and the start date', () => {
  it('studentToPick adds rank and the earliest first-day date (same rule as the roster)', () => {
    const rec = { id: 'recDemoMwRdYDXNQQ', fields: { fldDemoanOklPBrtX: 'Lani Demo', fldDemoLYmoHsCiGR: ['Gray Belt, 1 White Stripe'], fldDemoKTfdDOUabq: '3 White (G)', // v1.14.137: the roster's rank field, not the text one
      [STU.firstDayCurrent]: ['2025-03-02'], [STU.firstDayPrevious]: ['2024-08-15', 'not a date'] } };
    expect(studentToPick(rec)).toMatchObject({ rank: 'Gray Belt, 1 White Stripe', startedOn: '2024-08-15' });
    expect(studentToPick({ id: 'recDemoiGViXlPJjH', fields: {} })).toMatchObject({ rank: null, startedOn: null });
    expect(PICK_START_FIELDS).toEqual([STU.firstDayCurrent, STU.firstDayPrevious, STU.firstDayLegacy]);
  });
});

describe('UI', () => {
  it('Belt check: the shared card + person row; the badge counts the cards shown', () => {
    const src = fs.readFileSync('src/ui/Retention.tsx', 'utf8');
    expect(src).toMatch(/Belt check \{st && <span class="office__tabcount">\{beltRows\.value\.length\}<\/span>\}/);
    const belt = src.slice(src.indexOf('function BeltList'));
    expect(belt).toMatch(/class=\{`follow ret-card ret-card--belt-\$\{rd\.level\}`\}/);
    expect(belt).toMatch(/<PersonLine name=\{s\.student\.name\} photos=\{s\.student\.photos \?\? \[\]\}/);
  });
  it('Add student search: the shared person row; planned dates say so on the button', () => {
    const src = fs.readFileSync('src/ui/StudentPicker.tsx', 'utf8');
    expect(src).toMatch(/<PersonLine size="sm" name=\{displayPersonName\(s\.name\)\} photos=\{s\.photo \? \[\{ id: s\.id, url: s\.photo \}\] : \[\]\} rank=\{s\.rank \?\? null\} startedOn=\{s\.startedOn \?\? null\}>/);
    expect(src).toMatch(/planned \? 'Add to the planned class' : 'Add and mark Present'/);
  });
});
