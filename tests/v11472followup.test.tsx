/** @vitest-environment happy-dom */
// v1.14.72 follow-up (root-cause notes A, B, D3, D4): Share My Contact Info sits ABOVE the attendance history in Coach details and in
// the Students' View; Office status is read again on entering Coach Mode; the store lists only sellable categories; the bell
// dedupes and caps at 99+; the first background detail prefetch waits for the roster. Made-up people; no network.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type CoachDetail, type RosterRow } from '../src/api';
import { zonedTimeToMs } from '../src/domain/dates';
import { setClock } from '../src/lib/clock';
import { activeClassId, classes, classesFor, elevation, route, selectedDate, serverRows, today } from '../src/state/store';
import { refreshModeClock, resetRosterModes, startCoachSession, startRosterModes, endCoachSession } from '../src/state/rosterMode';
import { officeStatus } from '../src/state/office';
import { startOfficeStatusRefresh } from '../src/state/officeStatusRefresh';
import { badgeText } from '../src/state/notifications';
import { PREFETCH } from '../src/state/detailPrefetch';
import { AttendanceCoachView, StudentsViewBody, purchaseHint } from '../src/ui/AttendanceViews';
import { StorePicker, openStorePicker, storePicker } from '../src/ui/StorePicker';

const CLS = 'recDemoryvkLwCcQl';
const ROW = 'recBECCA00000001';
const row = (over: Partial<RosterRow> = {}): RosterRow => ({
  id: ROW, gymId: 'mima', isTest: true, date: today.value, classId: CLS, studentId: 'recDemogMJTqvYJlJ', studentName: 'Becca Test',
  firstName: 'Becca', soundsLike: null, prefers: null, photos: [], rank: 'White Belt', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: null, presents60AnyClass: 3, attendanceDetail: 'Regular', present: false, absent: false, age: null, className: 'Thu 3:10pm', ...over,
});
const coachData = (r: RosterRow): CoachDetail => ({
  row: r, startedAttending: null, totalClassesApprox: null, presents60AnyClass: 3, enrollments: [], overallAttendance: null, thisClassAttendance: null, unavailable: [],
  thisClass: { label: 'Thu 3:10pm', presents60: null, startedOn: null }, enrollment: null, adminNotesToCoach: null, inClassCoachNotes: '', recordCoachNote: null,
  notesAboutEnrollment: '', pauseEndDate: null, pauses: [], guardians: [{ id: 'guardian-1', name: 'Pat Test', relationship: 'Mom', phone: null }], age: null, studentDetails: null,
  recordCreatedBy: null, attendanceDateFriendly: today.value, className: 'Thu 3:10pm', adminReviewStatus: null,
}) as unknown as CoachDetail;
let host: HTMLElement;
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const before = (a: Element | null, b: Element | null) => !!a && !!b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => {
  resetRosterModes();
  setClock(() => zonedTimeToMs(today.value, '15:30'));
  route.value = { name: 'roster' };
  selectedDate.value = today.value;
  classes.value = [{ id: CLS, label: 'Thu 3:10pm', rosterChangeCount: 0 }];
  classesFor.value = { date: today.value, list: classes.value };
  activeClassId.value = CLS;
  serverRows.value = [row()];
  startRosterModes();
  refreshModeClock();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(async () => {
  await act(async () => render(null, host));
  host.remove();
  officeStatus.value = null; storePicker.value = null; elevation.value = null;
  setClock();
  vi.restoreAllMocks();
});

describe('A: Share My Contact Info above the attendance history', () => {
  it('Coach details: in the top actions, before the history (and the Students\' View tab has it before its history too)', async () => {
    officeStatus.value = { enabled: true, contactShare: true } as never;
    startCoachSession();
    elevation.value = { token: 'coach-fixture', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 };
    vi.spyOn(api, 'getCoachDetail').mockImplementation(async () => coachData(serverRows.value[0]));
    vi.spyOn(api, 'getDetailEdit').mockResolvedValue({ enabled: true, options: [] });
    await act(async () => render(h(AttendanceCoachView, { rowId: ROW }), host));
    await settle();
    const top = host.querySelector('.cv-top__actions [data-testid=share-contact-btn]');
    expect(top).toBeTruthy();
    // open the Students' View tab: its own button comes before its attendance history
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.cv-nav__item')].find((b) => /Students/.test(b.textContent || ''))!.click(); });
    await settle();
    const hist = host.querySelector('.ahist');
    expect(hist).toBeTruthy();
    expect(before(top, hist)).toBe(true);
    const inView = host.querySelector('.sv2 [data-testid=share-contact-btn]');
    expect(before(inView, hist)).toBe(true);
  });
  it('Students\' View (Student Mode): the button is before the history; gone when contact share is off', async () => {
    officeStatus.value = { enabled: true, contactShare: true } as never;
    await act(async () => render(h(StudentsViewBody, { row: row(), data: null, loading: false }), host));
    expect(before(host.querySelector('[data-testid=share-contact-btn]'), host.querySelector('.ahist'))).toBe(true);
    officeStatus.value = { enabled: true, contactShare: false } as never;
    await settle();
    expect(host.querySelector('[data-testid=share-contact-btn]')).toBeNull();
  });
  it('the dead StudentSection copy is gone (that screen is not in the attendance-only build)', () => {
    expect(readFileSync('src/ui/StudentSection.tsx', 'utf8')).not.toMatch(/openShareSheet\(/);
  });
  it('Office status is read again each time Coach Mode turns on (a flag change shows without a reload)', async () => {
    const get = vi.spyOn(api, 'getOfficeStatus').mockResolvedValue({ enabled: true, contactShare: true } as never);
    startOfficeStatusRefresh();
    endCoachSession();
    await settle();
    const n = get.mock.calls.length;
    startCoachSession();
    await settle();
    expect(get.mock.calls.length).toBe(n + 1);
    expect(officeStatus.value?.contactShare).toBe(true);
  });
});

describe('B: the store and the Purchase panel name only what can be sold', () => {
  it('nav: Rentals, Classes, Uniforms, Other + Charge replies; the Purchase hint matches', async () => {
    vi.spyOn(api, 'getStorePrices').mockResolvedValue({ live: false, prices: {} });
    await act(async () => render(h(StorePicker, {}), host));
    await act(async () => openStorePicker('Becca Test', { studentId: 'recDemogMJTqvYJlJ', category: 'belts' })); // not sellable -> first sellable
    expect([...host.querySelectorAll('.store__nav .cv-nav__item')].map((b) => b.textContent!.replace('common', '').trim())).toEqual(['Rentals', 'Classes', 'Uniforms', 'Other', 'Charge replies']);
    expect(host.querySelector('.store__nav .cv-nav__item--on')!.textContent).toMatch(/^Rentals/);
    expect(purchaseHint()).toBe('Rentals, classes, uniforms and other.');
  });
});

describe('D3 / D4', () => {
  it('the bell shows 99+ above 99', () => {
    expect(badgeText(4)).toBe('4');
    expect(badgeText(99)).toBe('99');
    expect(badgeText(100)).toBe('99+');
    expect(readFileSync('src/ui/Notifications.tsx', 'utf8')).toMatch(/\{badgeText\(n\)\}/);
    expect(readFileSync('src/state/notifications.ts', 'utf8')).toMatch(/seen\.has\(i\.id\)/);
  });
  it('the first background detail prefetch waits for the roster to settle (6 s), later ones keep the short delay', () => {
    expect(PREFETCH.firstDelayMs).toBeGreaterThanOrEqual(5000);
    expect(PREFETCH.startDelayMs).toBe(1500);
    expect(readFileSync('src/state/detailPrefetch.ts', 'utf8')).toMatch(/schedulePrefetch\(firstRun \? PREFETCH\.firstDelayMs : PREFETCH\.startDelayMs\)/);
  });
});
