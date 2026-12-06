/** @vitest-environment happy-dom */
// v1.14.59: CALAHR 1615 problems 2-6 (record links not found, junk names in the Inbox link picker, menu Clock in when
// already clocked in, the once-per-session "already clocked in" notice (see clockV2.ui), the photo PIN title).
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { isPlaceholderStudentName } from '../src/state/office';
import { personalPinAsk } from '../src/state/personal';
import { PersonalPinSheet } from '../src/ui/PersonalPinSheet';

const src = (p: string) => readFileSync(`${process.cwd()}/${p}`, 'utf8');

describe('#2 record links resolve against Airtable', () => {
  it('the server glue passes resolveLink (record exists -> label; missing -> not found; lookup error -> keep label)', () => {
    const s = src('server/secure.mjs');
    expect(s).toMatch(/createOfficeInboxRoutes\(\{[\s\S]*resolveLink: async \(link\)/);
    expect(s).toMatch(/student: STUDENTS_TABLE, enrollment: ENROLLMENTS_TABLE, guardian: GUARDIANS_TABLE/);
    expect(s).toMatch(/recordExists\(table, link\.ref\)\) \? \{ label \} : null; \} catch \{ return \{ label \}; \}/);
  });
});

describe('#3 Inbox link picker hides placeholder names', () => {
  it.each(['child_of_Kai_Meta_Lead', 'salesPosInterest Delgado', 'Co ?', '?', '', '  ', 'x', 'Kid Meta_Lead'])('hides %j', (n) => {
    expect(isPlaceholderStudentName(n)).toBe(true);
  });
  it.each(['Kai Delgado', 'Mia Woodfern', "Ke'ala Kahananui", 'José Núñez', 'Ana-Lei Smith', 'Bo'])('keeps %j', (n) => {
    expect(isPlaceholderStudentName(n)).toBe(false);
  });
  it('AdminApp filters the picker list', () => {
    expect(src('src/admin/AdminApp.tsx')).toMatch(/students=\{\(inboxNames\.data \|\| \[\]\)\.filter\(\(s\) => !isPlaceholderStudentName\(s\.name\)\)\}/);
  });
});

describe('#6 photo PIN prompt title', () => {
  const host = document.createElement('div');
  afterEach(() => { act(() => render(null, host)); personalPinAsk.value = null; });
  it('Student Mode photo unlock says "Unlock photo: who are you?"', () => {
    document.body.appendChild(host);
    act(() => { personalPinAsk.value = { why: 'Taking a student photo needs a coach PIN.', coachMode: true, photo: true }; render(<PersonalPinSheet />, host); });
    expect(host.querySelector('h2')?.textContent).toBe('Unlock photo: who are you?');
    expect(host.textContent).toContain('stays in Student Mode');
  });
  it('plain Coach Mode keeps its title', () => {
    act(() => { personalPinAsk.value = { why: 'to open Coach Mode', coachMode: true }; render(<PersonalPinSheet />, host); });
    expect(host.querySelector('h2')?.textContent).toBe('Coach Mode: who are you?');
  });
  it('the iPad photo ask passes the photo flag', () => {
    expect(src('src/state/coachLogin.ts')).toMatch(/askCoachModeSignIn\(lede \|\| 'to open Coach Mode', \{ photo: isStudentPhotoUnlock\(\) \}\)/);
  });
});
