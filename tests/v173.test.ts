/** @vitest-environment happy-dom */
// v1.7.3 (Gabe, 16 Nov 2026, Screen 60): Coach-mode roster header.
//   logo · date · Coach Mode badge (centered in the space between the date and the stack) · stack
//   stack, top to bottom (narrowest to widest, all centered): sync status, present count, Add student.
// Coach mode off keeps the v1.7.2 header. Add student is hidden on future dates (attendance-only build).
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RosterRow } from '../src/api';
import { APP_VERSION } from '../src/config';
import { v15 } from '../src/config/v15';
import { addDays, zonedTimeToMs } from '../src/domain/dates';
import { setClock } from '../src/lib/clock';
import { activeClassId, classes, classesFor, elevation, pinPrompt, route, selectedDate, serverRows, submitPrompt, today } from '../src/state/store';
import { coachModeOn, exitCoachMode, lockedClassKeys, openCoachView, refreshModeClock, resetRosterModes, rosterMode, startRosterModes } from '../src/state/rosterMode';
import { clearQueue } from '../src/sync/syncEngine';
import { picker } from '../src/state/studentPicker';
import { setTestTool } from '../src/testTools';
import { Header } from '../src/ui/Header';
import { TabsRow } from '../src/ui/Tabs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const css = read('src/styles/app.css');
const v173css = css.slice(css.indexOf('v1.7.3 (Gabe, 16 Nov 2026, Screen 60)'));
const flags = v15 as unknown as { attendanceOnly: boolean };

const t = () => today.value;
const row = (id: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date: t(), classId: 'samu', studentId: `s-${id}`, studentName: `Kid ${id}`,
  firstName: 'Kid', soundsLike: null, prefers: null, photos: [], rank: null, role: 'student', enrollmentId: null,
  presents60ThisEnrollment: null, presents60AnyClass: null, attendanceDetail: 'Regular', present: false, absent: false, ...over,
});

let host: HTMLElement;
/** Renders the header and the tabs row fresh (no reliance on async signal re-renders). */
const draw = () => {
  render(null, host);
  render(h('div', null, h(Header, null), h(TabsRow, null)), host);
  return host;
};
const classesOf = (el: Element | null | undefined) => (el ? String(el.getAttribute('class') || '') : '');
const stackItems = () => [...host.querySelectorAll('.count-stack > *')].map((e) => classesOf(e).split(' ')[0]);

async function enterCoachMode() {
  const ok = openCoachView(serverRows.value[0]);
  for (let i = 0; i < 50 && !pinPrompt.value; i++) await new Promise((r) => setTimeout(r, 1));
  expect((await submitPrompt('1234')).ok).toBe(true);
  expect(await ok).toBe(true);
  route.value = { name: 'roster' };
  expect(coachModeOn.value).toBe(true);
}

describe('v1.7.3 Coach-mode header', () => {
  beforeEach(async () => {
    setTestTool('latencyMs', 0);
    setTestTool('offline', false);
    await clearQueue();
    resetRosterModes();
    elevation.value = null;
    route.value = { name: 'roster' };
    selectedDate.value = t();
    classes.value = [
      { id: 'mini', label: '3:10 Mini Ninjas', rosterChangeCount: 0 },
      { id: 'samu', label: '4:00 Samurai Squad', rosterChangeCount: 0 },
    ];
    classesFor.value = { date: t(), list: classes.value };
    activeClassId.value = 'samu';
    serverRows.value = [row('recA'), row('recB', { present: true })];
    setClock(() => zonedTimeToMs(t(), '15:50'));
    startRosterModes();
    refreshModeClock();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(async () => {
    flags.attendanceOnly = false;
    render(null, host);
    document.body.innerHTML = '';
    selectedDate.value = t();
    setClock();
    resetRosterModes();
    await clearQueue();
  });

  it('is the current version (1.14.17)', () => {
    expect(APP_VERSION).toBe('1.14.152');
    expect(JSON.parse(read('package.json')).version).toBe('1.14.152');
  });

  it('Coach mode off (v1.12.0): Student Mode badge, and the SAME tidy stack as Coach mode (bell + Synced, count) with no menu', () => {
    expect(coachModeOn.value).toBe(false);
    draw();
    expect(host.querySelector('.coach-mode-slot .coach-mode-btn--student')?.textContent).toMatch(/Student Mode\s*Tap to enter coach mode/);
    expect(host.querySelector('header .topbar__end > .count-stack.count-stack--tidy')).not.toBeNull();
    expect(stackItems().slice(0, 2)).toEqual(['count-stack__row', 'present-box']);
    expect(host.querySelector('.count-stack__row .msg-bell')).not.toBeNull();
    expect(host.querySelector('.coach-menu')).toBeNull();
  });

  it('Coach mode on: logo · date · badge · stack, and the stack is sync, present count, Add student', async () => {
    await enterCoachMode();
    draw();
    const header = host.querySelector('header.topbar')!;
    expect(classesOf(header)).toMatch(/topbar--coach-on/);
    // v1.13.0 (t291u): logo, date, then one end block: badge, stack, three-line menu.
    expect([...header.children].map((e) => classesOf(e).split(' ')[0])).toEqual(['brand', 'dateheader-wrap', 'topbar__end']);
    expect([...header.querySelector('.topbar__end')!.children].map((e) => classesOf(e).split(' ')[0])).toEqual(['coach-mode-slot', 'count-stack', 'coach-menu']);
    expect(header.querySelector('.coach-mode-slot > .coach-mode-btn')?.textContent).toMatch(/Coach Mode/);
    expect(header.querySelector('.count-stack')!.classList.contains('count-stack--coach')).toBe(true);
    expect(stackItems()).toEqual(['count-stack__row', 'present-box', 'btn-primary']);
    expect(host.querySelector('.count-stack .btn-add-student')?.textContent).toMatch(/Add student/);
    // Add student moved out of the tabs row (one button only) on the iPad. v1.14.17 (design review): phones show a copy in
    // the class row instead (.tabsrow__add-phone, hidden by CSS on iPad; the header one is hidden on phones).
    const notPhoneCopy = (sel: string) => [...host.querySelectorAll(sel)].filter((b) => !b.closest('.tabsrow__add-phone'));
    expect(notPhoneCopy('.tabsrow .btn-add-student')).toHaveLength(0);
    expect(notPhoneCopy('.btn-add-student')).toHaveLength(1);
    expect(host.querySelectorAll('.tabsrow__add-phone .btn-add-student').length).toBe(1);
  });

  it('Coach Mode button still ends Coach mode and the header goes back to the v1.7.2 layout', async () => {
    await enterCoachMode();
    draw();
    (host.querySelector('.coach-mode-btn') as HTMLButtonElement).click();
    expect(coachModeOn.value).toBe(false);
    draw();
    expect(host.querySelector('.coach-mode-slot .coach-mode-btn--student')).not.toBeNull();
    // v1.12.0 (Gabe t266u): back in Student mode the stack keeps the same tidy order; only the menu button goes.
    expect(stackItems().slice(0, 2)).toEqual(['count-stack__row', 'present-box']);
    expect(host.querySelector('.coach-menu')).toBeNull();
  });

  it('attendance-only build: Add student at the bottom of the stack today, hidden on a future date', async () => {
    flags.attendanceOnly = true;
    await enterCoachMode();
    expect(rosterMode.value).toBe('coach');
    draw();
    expect(stackItems()).toEqual(['count-stack__row', 'present-box', 'btn-primary']);
    selectedDate.value = addDays(t(), 3);
    draw();
    expect(host.querySelector('.coach-mode-slot .coach-mode-btn')).not.toBeNull();
    expect(stackItems()).toEqual(['count-stack__row', 'present-box']);
    expect(host.querySelector('.btn-add-student')).toBeNull();
    // v1.8.5: Coach mode off -> Add student is still VISIBLE; its tap asks for the coach PIN first.
    // v1.12.0 (Gabe t266u): it sits at the bottom of the same header stack as in Coach mode (one button only).
    selectedDate.value = t();
    exitCoachMode();
    draw();
    expect(host.querySelector('.btn-add-student')?.getAttribute('aria-label')).toBe('Add student (coach PIN)');
    expect(stackItems()).toEqual(['count-stack__row', 'present-box', 'btn-primary']);
    expect([...host.querySelectorAll('.btn-add-student')].filter((b) => !b.closest('.tabsrow__add-phone'))).toHaveLength(1);
    // Tap -> coach PIN. Cancel: nothing happens (still Student mode, no picker).
    const btn = () => host.querySelector('.btn-add-student') as HTMLButtonElement;
    btn().click();
    for (let i = 0; i < 50 && !pinPrompt.value; i++) await new Promise((r) => setTimeout(r, 1));
    pinPrompt.value!.resolve(null);
    await new Promise((r) => setTimeout(r, 5));
    expect(coachModeOn.value).toBe(false);
    expect(picker.value).toBeNull();
    // Tap again (twice, a double tap), correct PIN: ONE prompt, then Coach mode AND Add student opens.
    btn().click();
    btn().click();
    for (let i = 0; i < 50 && !pinPrompt.value; i++) await new Promise((r) => setTimeout(r, 1));
    expect((await submitPrompt('1234')).ok).toBe(true);
    for (let i = 0; i < 50 && !picker.value; i++) await new Promise((r) => setTimeout(r, 1));
    expect(coachModeOn.value).toBe(true);
    expect(picker.value?.mode.kind).toBe('add');
    picker.value = null;
    // A locked (completed) roster: no Add student until Coach unlock.
    exitCoachMode();
    lockedClassKeys.value = new Set([`${t()}|${activeClassId.value}`]);
    draw();
    expect(host.querySelector('.btn-add-student')).toBeNull();
    lockedClassKeys.value = new Set();
  });

  it('CSS: four-column Coach-mode header, centered stack, badge back to the v1.5.2 banner size', () => {
    expect(v173css).toMatch(/\.topbar--coach-on \{ grid-template-columns: minmax\(max-content, 1fr\) auto minmax\(0, 1fr\) auto;/);
    expect(v173css).toMatch(/\.coach-mode-slot \{[^}]*justify-content: center;/);
    expect(v173css).toMatch(/\.count-stack--coach \{[^}]*flex-direction: column;[^}]*align-items: center;/);
    expect(v173css).toMatch(/\.topbar--coach-on \.coach-mode-btn \{[^}]*min-height: 64px;[^}]*border-radius: 14px;/);
    expect(v173css).toMatch(/\.coach-mode-btn__text b \{ font-size: clamp\(22px, 2\.25vw, 30px\); font-weight: 800;/);
    // The v1.5.2 Coach Check-in banner this size comes from.
    expect(css).toMatch(/\.mode-banner \{ min-height: 64px; \}/);
    expect(css).toMatch(/\.mode-banner__title \{ font-size: 30px; \}/);
    // Portrait: the stack spans two rows; the badge sits under the date.
    expect(v173css).toMatch(/@media \(orientation: portrait\) \{[\s\S]*?grid-template-areas: "brand date stack" "\. coach stack";/);
    expect(v173css).toMatch(/@media \(orientation: portrait\) and \(max-width: 799px\)/);
  });
});
