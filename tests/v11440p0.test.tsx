/** @vitest-environment happy-dom */
// v1.14.40 (P0, Gabe-approved 23 Nov 2026):
//   1. Student-mode student details must scroll on an iPad in landscape (> 1000 px wide): v175.css clipped every .cv__body.
//   2. SOP rule 8: "The Purchase button stays hidden unless purchasing is on, and then appears only in Coach Mode."
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { RosterRow } from '../src/api';
import { officeStatus } from '../src/state/office';
import { purchaseButtonOn, purchasingOn } from '../src/state/purchaseGate';
import { resetRosterModes, startCoachSession } from '../src/state/rosterMode';
import { StudentsViewBody } from '../src/ui/AttendanceViews';
import { StudentSection } from '../src/ui/StudentSection';

const row: RosterRow = {
  id: 'recBIRCH0000001', gymId: 'mima', isTest: true, date: '2026-11-23', classId: 'recDemoAZKKtfkgbF', studentId: 'recSTUDENT000001',
  studentName: 'Finn Rowan', firstName: 'Finn', soundsLike: null, prefers: null, photos: [], rank: 'White Belt', role: 'student',
  enrollmentId: null, presents60ThisEnrollment: null, presents60AnyClass: 3, attendanceDetail: 'Regular', present: false, absent: false,
  age: null, className: 'Mon 3:10pm Mini Ninjas',
} as RosterRow;
const on = { enabled: true, admin: false, adminPinSet: true, purchases: true };
let host: HTMLElement | null = null;
async function draw(node: preact.VNode<any>) { // eslint-disable-line @typescript-eslint/no-explicit-any
  host = document.createElement('div');
  document.body.appendChild(host);
  await act(async () => render(node, host!));
  return host;
}
const hasPurchase = (el: HTMLElement) => [...el.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Purchase');
afterEach(async () => {
  if (host) await act(async () => render(null, host!));
  host?.remove();
  host = null;
  officeStatus.value = null;
  resetRosterModes();
});

describe('v1.14.40 P0-1: student details scroll on an iPad in landscape', () => {
  const css = readFileSync('src/styles/v175.css', 'utf8');
  const block = css.slice(css.indexOf('@media (orientation: landscape) and (min-width: 1001px)'));
  const landscape = block.slice(0, block.indexOf('\n}\n'));
  it('the landscape rule no longer clips every .cv__body; only the Coach view (whose panes scroll inside) clips', () => {
    expect(landscape).toContain('.cv--coach .cv__body { overflow: hidden; }');
    for (const line of landscape.split('\n')) {
      if (/^\s*\.cv__body\s*\{/.test(line)) expect(line, line).not.toMatch(/overflow/);
    }
  });
  it('the base rule still lets .cv__body scroll (Student mode is .cv--students, not .cv--coach)', () => {
    expect(readFileSync('src/styles/app.css', 'utf8')).toMatch(/\.cv__body \{[^}]*overflow: auto/);
    expect(readFileSync('src/ui/AttendanceViews.tsx', 'utf8')).toMatch(/<div class="cv cv--students" role="dialog"/);
  });
});

describe('v1.14.40 P0-2: Purchase only when purchasing is on, and only in Coach Mode', () => {
  it('the gate: off until the server says purchasing is on; student details also need Coach Mode', () => {
    expect(purchasingOn.value).toBe(false);
    expect(purchaseButtonOn.value).toBe(false);
    officeStatus.value = on;
    expect(purchasingOn.value).toBe(true);
    expect(purchaseButtonOn.value).toBe(false); // Student mode
    startCoachSession();
    expect(purchaseButtonOn.value).toBe(true);
    officeStatus.value = { ...on, purchases: false };
    expect(purchaseButtonOn.value).toBe(false);
  });
  it('Students\' View and the student section show Purchase only when told to', async () => {
    const off = await draw(h(StudentsViewBody, { row, data: null, loading: false }));
    expect(hasPurchase(off)).toBe(false);
    const yes = await draw(h(StudentsViewBody, { row, data: null, loading: false, purchase: true }));
    expect(hasPurchase(yes)).toBe(true);
    expect(hasPurchase(await draw(h(StudentSection, { row, data: null })))).toBe(false);
    expect(hasPurchase(await draw(h(StudentSection, { row, data: null, purchase: true })))).toBe(true);
  });
  it('wiring: v1.14.68: Purchase only in Coach Mode, everywhere (replaces the v1.14.60 Student-details button)', () => {
    const v = readFileSync('src/ui/AttendanceViews.tsx', 'utf8');
    expect(v).toContain('parents purchase={purchaseButtonOn.value}'); // v1.14.137: camera={…} now hides on a locked past date in Student Mode
    expect(v).not.toMatch(/purchasingOn/);
    expect(v).toContain('<StudentsViewBody row={row} data={data} loading={loading} purchase={purchaseButtonOn.value} />');
    expect(v).toMatch(/\{purchaseButtonOn\.value && \(\s*<button type="button" class=\{`cv-nav__item/);
    expect(readFileSync('src/ui/DetailViews.tsx', 'utf8')).toContain('purchase={purchaseButtonOn.value}');
    const c = readFileSync('src/ui/CoachView.tsx', 'utf8');
    expect(c).toContain(".filter((s) => s !== 'purchase' || purchaseButtonOn.value)");
  });
});
