/** @vitest-environment happy-dom */
// v1.5.3-dev (Gabe, 15 Nov 2026): after Attendance Completed the roster auto-advances to the
// next class slot that day; a completed class shows "Will automatically unlock at 12:00 AM
// tonight" and unlocks by itself at midnight (Pacific/Honolulu). Plus the button/banner styling.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RosterRow } from '../src/api';
import { v15 } from '../src/config/v15';
import { addDays, zonedTimeToMs } from '../src/domain/dates';
import { formatUnlockAt, lockUnlocksAtMs, nextClassAfter, pruneExpiredLocks } from '../src/domain/rosterModes';
import { setClock } from '../src/lib/clock';
import { activeClassId, classes, classesFor, elevation, pinPrompt, serverRows, submitPrompt, today } from '../src/state/store';
import {
  completeAttendance,
  enterCoachMode,
  lockedClassKeys,
  refreshModeClock,
  resetRosterModes,
  rosterMode,
  startRosterModes,
} from '../src/state/rosterMode';
import { clearQueue } from '../src/sync/syncEngine';
import { setTestTool } from '../src/testTools';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const TABS = [
  { id: 'mini', label: '3:10 Mini Ninjas' },
  { id: 'samu', label: '4:00 Samurai Squad' },
  { id: 'teen', label: '5:05 Teen and Adult' },
];
const at = (date: string, hhmm: string) => zonedTimeToMs(date, hhmm);

describe('pure rules: midnight unlock and next class', () => {
  const D = '2026-11-16';
  it('a completed class unlocks at 12:00 AM that night (start of the next day, Honolulu)', () => {
    expect(lockUnlocksAtMs(D)).toBe(at('2026-11-17', '00:00'));
    expect(new Date(lockUnlocksAtMs(D)).toISOString()).toBe('2026-11-17T10:00:00.000Z'); // HST = UTC-10
  });
  it('the unlock text names the real time', () => {
    expect(formatUnlockAt(D, at(D, '16:20'))).toBe('12:00 AM tonight');
    expect(formatUnlockAt(D, at('2026-11-15', '16:20'))).toBe('12:00 AM Tue, Nov 17');
  });
  it('locks expire exactly at midnight', () => {
    const keys = new Set([`${D}|samu`, `${D}|teen`, `2026-11-15|samu`]);
    expect([...pruneExpiredLocks(keys, at(D, '23:59'))]).toEqual([`${D}|samu`, `${D}|teen`]);
    expect([...pruneExpiredLocks(keys, at('2026-11-17', '00:00'))]).toEqual([]);
  });
  it('next class slot by start time; null after the last', () => {
    const shuffled = [TABS[2], TABS[0], TABS[1]];
    expect(nextClassAfter(D, shuffled, 'mini')).toBe('samu');
    expect(nextClassAfter(D, shuffled, 'samu')).toBe('teen');
    expect(nextClassAfter(D, shuffled, 'teen')).toBeNull();
    const airtable = [{ id: 'c3', label: '#03_Mon_5pm' }, { id: 'c1', label: '#01_Mon_3pm' }, { id: 'c2', label: '#02_Mon_4pm' }];
    expect(nextClassAfter(D, airtable, 'c1')).toBe('c2');
  });
});

describe('roster: auto-advance after Attendance Completed', () => {
  const t = () => today.value;
  const row = (over: Partial<RosterRow> = {}): RosterRow => ({
    id: 'recTESTrow1', gymId: 'mima', isTest: true, date: t(), classId: 'samu', studentId: 's1', studentName: 'Pua Yamada',
    firstName: 'Pua', soundsLike: null, prefers: null, photos: [], rank: null, role: 'student', enrollmentId: null,
    presents60ThisEnrollment: null, presents60AnyClass: null, attendanceDetail: 'Regular', present: false, absent: false, ...over,
  });
  const pin = async () => {
    for (let i = 0; i < 50 && !pinPrompt.value; i++) await new Promise((r) => setTimeout(r, 1));
    expect(pinPrompt.value).not.toBeNull();
    return submitPrompt('1234');
  };
  // v1.6.0: no Coach mode; Mark attendance completed works straight from the roster.
  const coach = async () => {
    void enterCoachMode;
    void pin;
  };

  beforeEach(async () => {
    (v15 as { autoAdvanceAfterComplete: boolean }).autoAdvanceAfterComplete = true;
    setTestTool('latencyMs', 0);
    setTestTool('offline', false);
    await clearQueue();
    resetRosterModes();
    elevation.value = null;
    classes.value = TABS.map((c) => ({ ...c, rosterChangeCount: 0 }));
    classesFor.value = { date: t(), list: classes.value };
    activeClassId.value = 'samu';
    serverRows.value = [row()];
    setClock(() => at(t(), '15:50'));
    startRosterModes();
    refreshModeClock();
  });
  afterEach(async () => {
    setClock();
    resetRosterModes();
    await clearQueue();
  });

  it('4:00 completed -> the app moves to 5:05 Teen and Adult in Student Check-in; 4:00 stays locked', async () => {
    expect(v15.lockUnlockRule).toBe('manual');
    await coach();
    expect(completeAttendance()).toBe(true);
    expect(lockedClassKeys.value.has(`${t()}|samu`)).toBe(true);
    expect(activeClassId.value).toBe('teen');
    expect(rosterMode.value).toBe('student');
    activeClassId.value = 'samu'; // tap back to the 4:00 tab
    expect(rosterMode.value).toBe('locked');
  });

  it('the last class of the day stays on the locked view', async () => {
    activeClassId.value = 'teen';
    setClock(() => at(t(), '17:00'));
    refreshModeClock();
    await coach();
    completeAttendance();
    expect(activeClassId.value).toBe('teen');
    expect(rosterMode.value).toBe('locked');
  });

  it('v1.6.0: no automatic unlock: the class stays locked past midnight until Coach unlock', async () => {
    await coach();
    completeAttendance();
    activeClassId.value = 'samu';
    setClock(() => at(t(), '23:59'));
    refreshModeClock();
    activeClassId.value = 'samu'; // (the 5:05 window opened meanwhile and moved the tab)
    expect(rosterMode.value).toBe('locked');
    setClock(() => at(addDays(t(), 1), '00:00'));
    refreshModeClock();
    expect(lockedClassKeys.value.has(`${t()}|samu`)).toBe(true);
  });
});

describe('v1.5.3 visuals', () => {
  const css = read('src/styles/app.css');
  it('buttons: brand blue fill, gold edge, drop shadow, icon; banners flat', () => {
    expect(css).toMatch(/\.btn-brand \{[\s\S]*?background: #128EFE !important;[\s\S]*?border: 3px solid #FFD731 !important;[\s\S]*?box-shadow: 0 6px 16px/);
    expect(css).toMatch(/\.mode-banner, \.locked-center \.mode-banner \{ box-shadow: none !important;/);
    const tabs = read('src/ui/Tabs.tsx');
    expect(tabs).toMatch(/btn-complete--big btn-brand[\s\S]*?v15\.modeLabels\.complete/);
    expect(tabs).not.toMatch(/<CheckCircleIcon/);
    expect(tabs).toMatch(/btn-add-student btn-brand/);
    expect(tabs).toMatch(/unlock-choice__btn--coach btn-brand[\s\S]*?<ClipboardIcon/);
    expect(tabs).toMatch(/unlock-choice__btn--student btn-brand[\s\S]*?<PersonIcon/);
    const header = read('src/ui/Header.tsx');
    expect(header).toMatch(/btn-unlock btn-brand[\s\S]*?<UnlockIcon/);
    expect(header).not.toMatch(/unlockAtText|automatically unlock/);
  });
  it('tagline is bold; gray backgrounds became light blue #E9F5FF', () => {
    expect(css).toMatch(/\.brand-wordmark__tagline \{ font-weight: 700;/);
    expect(css).toMatch(/barlow-latin-700-normal\.woff2/);
    for (const g of ['#ece9e3', '#eceef1', '#ecebe7', '#f0eee9', '#e6e4df', '#e8e6e2', '#f6f3ec', '#ecebe8']) {
      expect(css.toLowerCase().match(new RegExp(`background[^;]*${g}`))).toBeNull();
    }
    expect(css).toMatch(/--surface-2: #E9F5FF/);
  });
});
