/** @vitest-environment happy-dom */
// v1.7.1: Change student / Add walk-in are Coach-mode only in the app.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { resetRosterModes, startCoachSession } from '../src/state/rosterMode';
import { closePicker, openAddWalkIn, picker } from '../src/state/studentPicker';
import { today } from '../src/state/store';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('v1.7.1 coach picker gating', () => {
  afterEach(() => {
    closePicker();
    resetRosterModes();
  });
  it('Add walk-in opens only in Coach mode, for today or a past date, not a future date', () => {
    expect(openAddWalkIn('recDemoMrGGgLEIUA', '#01', today.value)).toBe(false);
    startCoachSession();
    expect(openAddWalkIn('recDemoMrGGgLEIUA', '#01', '2099-01-01')).toBe(false);
    expect(openAddWalkIn('recDemoMrGGgLEIUA', '#01', '2020-01-01')).toBe(true);
    closePicker();
    expect(openAddWalkIn('recDemoMrGGgLEIUA', '#01', today.value)).toBe(true);
    expect(picker.value?.mode.kind).toBe('add');
    expect(picker.value?.mode).toMatchObject({ date: today.value });
  });
  it('the picker closes when Coach mode ends', () => {
    startCoachSession();
    openAddWalkIn('recDemoMrGGgLEIUA', '#01', today.value);
    resetRosterModes();
    expect(picker.value).toBeNull();
  });
  it('buttons: Change student in the coach view; Add student on the roster (coach PIN outside Coach mode)', () => {
    expect(read('src/ui/AttendanceViews.tsx')).toMatch(/openChangeStudent\(row\.id\)[\s\S]*Change student/);
    // v1.8.5: visible in Student mode too; outside Coach mode the tap asks for the coach PIN first.
    expect(read('src/ui/Tabs.tsx')).toMatch(/if \(inCoach \|\| \(await enterCoachMode\(\)\)\) open\(\);/);
    expect(read('src/state/studentPicker.ts')).toMatch(/Needs wifi/);
    expect(read('src/ui/StudentPicker.tsx')).toMatch(/walkInWhenLabel/);
    expect(read('src/ui/StudentPicker.tsx')).toMatch(/Already on roster/);
    expect(read('src/ui/StudentPicker.tsx')).toMatch(/mode\.currentName} → \$\{p\.chosen\.name/);
  });
});
