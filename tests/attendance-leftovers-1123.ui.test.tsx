/** @vitest-environment happy-dom */
// Nov 27, 2026: UI tests for the three Nov 23 attendance-app leftovers:
//   1. PausedChip ("Paused until Mon, Dec 8" / "Paused", flag MIMA_PAUSED_CHIP, Student & Coach mode)
//   2. StudentPicker "Parent" tag (flag MIMA_PARENT_ENROLL_SEARCH)
//   3. SharedWithYou (names only before coach PIN unlock, 5-min unlock preserving Student Mode, read-only, flag gates)
// Synthetic data only: Example names, example.invalid emails, 202-555-01xx numbers.
import 'fake-indexeddb/auto';
import { h, render, type ComponentChild } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RosterRow } from '../src/api';
import { pausedChipText } from '../src/domain/pausedChip';
import { PausedChip } from '../src/ui/PausedChip';
import { StudentCard } from '../src/ui/StudentCard';
import { StudentPickerSheet } from '../src/ui/StudentPicker';
import { SharedWithYou } from '../src/ui/SharedWithYou';
import { StudentParents } from '../src/ui/StudentParents';
import { officeStatus } from '../src/state/office';
import { picker } from '../src/state/studentPicker';
import { clearSharedViewUnlock, sharedViewUnlock } from '../src/state/contactShareView';
import { deviceSession, elevation, pinPrompt, today } from '../src/state/store';
import { resetRosterModes, startCoachSession } from '../src/state/rosterMode';

let host: HTMLDivElement | null = null;
const tick = async () => {
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
async function draw(node: ComponentChild) {
  if (host) { await act(async () => render(null, host!)); host.remove(); }
  host = document.createElement('div');
  document.body.appendChild(host);
  await act(async () => { render(node, host!); });
  await tick();
  return host;
}

const baseRow = (over: Partial<RosterRow> = {}): RosterRow => ({
  id: 'recDemoPoHDfNyQNN',
  gymId: 'mima-honolulu',
  isTest: true,
  date: '2025-11-27',
  classId: 'recDemoYwgozpaSpn',
  studentId: 'recDemobfHTYFzVHO',
  studentName: 'Example Kid',
  firstName: 'Example',
  soundsLike: null,
  prefers: null,
  photos: [],
  rank: 'White Belt',
  role: 'student',
  enrollmentId: 'recDemoBKSHLsoFlY',
  presents60ThisEnrollment: 4,
  presents60AnyClass: 4,
  attendanceDetail: 'Regular',
  present: false,
  ...over,
});

afterEach(async () => {
  if (host) { await act(async () => render(null, host!)); host.remove(); host = null; }
  officeStatus.value = null;
  picker.value = null;
  deviceSession.value = null;
  elevation.value = null;
  pinPrompt.value = null;
  resetRosterModes();
  clearSharedViewUnlock();
  vi.unstubAllGlobals();
});

describe('Item 1 — PausedChip UI (MIMA_PAUSED_CHIP)', () => {
  it('formats "Paused until Mon, Dec 8" with end date, "Paused" without end date, and null when not paused', () => {
    expect(pausedChipText('2025-11-27', { paused: true, pausedUntil: '2025-12-08' })).toBe('Paused until Mon, Dec 8');
    expect(pausedChipText('2025-11-27', { paused: true, pausedUntil: null })).toBe('Paused');
    expect(pausedChipText('2025-11-27', { paused: true, pausedUntil: '2025-11-20' })).toBe('Paused');
    expect(pausedChipText('2025-11-27', { paused: false })).toBeNull();
    expect(pausedChipText('2025-11-27', { pauses: [{ start: '2025-12-01', end: '2025-12-10' }] })).toBeNull();
    expect(pausedChipText('2025-11-27', { pauses: [{ start: '2025-11-20', end: '2025-12-08' }] })).toBe('Paused until Mon, Dec 8');
  });

  it('renders on roster card and Student details in both Student and Coach mode only when paused and flag on', async () => {
    today.value = '2025-11-27';
    const pausedWithEnd = baseRow({ paused: true, pausedUntil: '2025-12-08' });
    const pausedNoEnd = baseRow({ paused: true, pausedUntil: null });
    const active = baseRow({ paused: false });

    // Flag off -> nothing shown
    officeStatus.value = { enabled: true, admin: false, adminPinSet: true, pausedChip: false };
    let el = await draw(h(StudentCard, { row: pausedWithEnd }));
    expect(el.querySelector('[data-testid=paused-chip]')).toBeNull();

    // Flag on -> Student mode roster card shows "Paused until Mon, Dec 8"
    officeStatus.value = { enabled: true, admin: false, adminPinSet: true, pausedChip: true };
    resetRosterModes();
    el = await draw(h(StudentCard, { row: pausedWithEnd }));
    expect(el.querySelector('[data-testid=paused-chip]')?.textContent).toBe('Paused until Mon, Dec 8');

    // Coach mode roster card also shows chip
    startCoachSession();
    el = await draw(h(StudentCard, { row: pausedNoEnd }));
    expect(el.querySelector('[data-testid=paused-chip]')?.textContent).toBe('Paused');

    // Not paused -> no chip
    el = await draw(h(StudentCard, { row: active }));
    expect(el.querySelector('[data-testid=paused-chip]')).toBeNull();

    // Student details (via StudentParents mount) shows chip with no start date or reason
    resetRosterModes();
    el = await draw(h(StudentParents, { row: pausedWithEnd, guardians: [], loading: false }));
    expect(el.querySelector('[data-testid=paused-chip]')?.textContent).toBe('Paused until Mon, Dec 8');
    expect(el.textContent).not.toContain('2025-11-20');

    // Standalone PausedChip with data.pauses fallback
    el = await draw(h(PausedChip, { row: active, data: { pauses: [{ start: '2025-11-20', end: '2025-12-08' }] } }));
    expect(el.querySelector('[data-testid=paused-chip]')?.textContent).toBe('Paused until Mon, Dec 8');
  });
});

describe('Item 2 — StudentPicker Parent tag', () => {
  it('shows a small "Parent" tag only for results with parentEnrollment: true', async () => {
    picker.value = {
      mode: { kind: 'add', classId: 'recDemoYwgozpaSpn', classLabel: 'Mon 3:10pm Mini Ninjas', date: '2026-11-27' },
      q: 'example',
      all: false,
      loading: false,
      resultsQ: 'example',
      results: [
        { id: 'recDemoeaUqehfgqp', name: 'Example Mary Parent', photo: null, active: true, detail: null, parentEnrollment: true },
        { id: 'recDemoJbDVShnEsV', name: 'Example Kai Student', photo: null, active: true, detail: 'White Belt' },
      ],
      error: null,
      chosen: null,
      saving: false,
      duplicate: null,
      detail: 'Make Up',
      form: null,
      matches: null,
      confirmNew: false,
    };
    const el = await draw(h(StudentPickerSheet, {}));
    const rows = [...el.querySelectorAll('.sp__row')];
    expect(rows).toHaveLength(2);
    const maryRow = rows.find((r) => r.textContent?.includes('Example Mary Parent'))!;
    const kaiRow = rows.find((r) => r.textContent?.includes('Example Kai Student'))!;
    expect(maryRow.querySelector('[data-testid=parent-tag]')?.textContent).toBe('Parent');
    expect(kaiRow.querySelector('[data-testid=parent-tag]')).toBeNull();
  });
});

describe('Item 3 — SharedWithYou UI (MIMA_CONTACT_SHARE_VIEW + MIMA_CONTACT_SHARE)', () => {
  const STU_ID = 'recDemodVfILnWXSh';

  it('renders nothing and makes zero requests when either flag is off', async () => {
    const fetchStub = vi.fn(() => { throw new Error('must_not_fetch'); });
    vi.stubGlobal('fetch', fetchStub);
    for (const st of [
      null,
      { enabled: true, admin: false, adminPinSet: true, contactShare: false, contactShareView: true },
      { enabled: true, admin: false, adminPinSet: true, contactShare: true, contactShareView: false },
      { enabled: true, admin: false, adminPinSet: true, contactShare: false, contactShareView: false },
    ]) {
      officeStatus.value = st as never;
      const el = await draw(h(SharedWithYou, { studentId: STU_ID }));
      expect(el.querySelector('[data-testid=shared-with-you]')).toBeNull();
      expect(fetchStub).not.toHaveBeenCalled();
    }
  });

  it('shows names only until coach PIN unlock, preserves Student Mode, and renders read-only details without call/text/send links', async () => {
    officeStatus.value = { enabled: true, admin: false, adminPinSet: true, contactShare: true, contactShareView: true };
    const expiresAt = Date.now() + 60_000;
    deviceSession.value = { token: 'device-tok', role: 'device', gymId: 'mima', expiresAt } as never;
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const fetchStub = vi.fn(async (url: string, init: RequestInit = {}) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      calls.push({ url: String(url), headers });
      const u = new URL(String(url), 'http://x.test');
      if (u.searchParams.get('details') === '1') {
        if (!headers['X-Coach-Token']) return new Response(JSON.stringify({ error: 'no_coach_session' }), { status: 403 });
        return new Response(
          JSON.stringify({
            detailsUnlocked: true,
            shares: [
              {
                requestId: 'req_ok',
                offeringStudentFirst: 'Example Kai',
                offeringGuardianNames: ['Example Pat Offer'],
                approvedAt: '2026-11-27T20:00:00Z',
                contacts: [{ name: 'Example Pat Offer', phone: '(202) 555-0142', email: 'pat.offer@example.invalid' }],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          detailsUnlocked: false,
          shares: [
            {
              requestId: 'req_ok',
              offeringStudentFirst: 'Example Kai',
              offeringGuardianNames: ['Example Pat Offer'],
              approvedAt: '2026-11-27T20:00:00Z',
            },
          ],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchStub);

    const el = await draw(h(SharedWithYou, { studentId: STU_ID }));
    expect(el.querySelector('[data-testid=shared-with-you]')).toBeTruthy();
    expect(el.textContent).toContain("Example Kai's family");
    expect(el.textContent).toContain('Example Pat Offer');
    expect(el.querySelector('[data-testid=swy-unlock]')?.textContent).toBe('Unlock with coach PIN to see details');
    // Phone & email MUST be hidden before PIN unlock
    expect(el.textContent).not.toContain('555-0142');
    expect(el.textContent).not.toContain('example.invalid');

    // Tap unlock -> triggers coach PIN prompt
    await act(async () => { (el.querySelector('[data-testid=swy-unlock]') as HTMLButtonElement).click(); });
    expect(pinPrompt.value).toBeTruthy();
    // Simulate coach entering valid PIN (resolves pinPrompt)
    const resolve = pinPrompt.value!.resolve;
    pinPrompt.value = null;
    await act(async () => { resolve({ token: 'coach-pin-tok', role: 'coach', gymId: 'mima', expiresAt } as never); });
    await tick();

    // Details are now shown, Student Mode elevation is NOT leaked, 5-min unlock is recorded
    expect(elevation.value).toBeNull();
    expect(sharedViewUnlock.value?.studentId).toBe(STU_ID);
    expect(el.textContent).toContain('(202) 555-0142');
    expect(el.textContent).toContain('pat.offer@example.invalid');
    expect(el.querySelector('[data-testid=swy-unlock]')).toBeNull();
    // Strictly read only: no links, no call/text/send controls
    expect(el.querySelectorAll('a')).toHaveLength(0);
    expect(el.querySelectorAll('button')).toHaveLength(0);
    expect(calls.some((c) => c.url.includes('details=1') && c.headers['X-Coach-Token'] === 'coach-pin-tok')).toBe(true);
  });

  it('hides section completely when no approved shares exist', async () => {
    officeStatus.value = { enabled: true, admin: false, adminPinSet: true, contactShare: true, contactShareView: true };
    deviceSession.value = { token: 'device-tok', role: 'device', gymId: 'mima', expiresAt: Date.now() + 60_000 } as never;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ shares: [], detailsUnlocked: false }), { status: 200 })));
    const el = await draw(h(SharedWithYou, { studentId: STU_ID }));
    expect(el.querySelector('[data-testid=shared-with-you]')).toBeNull();
  });
});
