/** @vitest-environment happy-dom */
// v1.14.84 (CALAHR 3:15 PM item 6). One PIN: with the server's coachMode answer an iPad sign-in lands in Coach Mode (no second
// PIN); without it, Gabe's 23 Nov rule (Student Mode). The Clock in ask shows once per coach per day per app session: the sign-in
// shows it, a Coach Mode re-entry (including the star menu's "Assign performance rating") does not, the menu's Clock in always does.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { signInCoach } from '../src/state/coachLogin';
import { coachModeOn, endCoachSession, resetRosterModes } from '../src/state/rosterMode';
import { reviewerSession } from '../src/state/review';
import { elevation } from '../src/state/store';
import { clockNotice, showClockNotice } from '../src/state/clockNotice';

const login = (over: Record<string, unknown> = {}) => ({
  token: 'device-fixture', role: 'device', gymId: 'mima', expiresAt: Date.now() + 3600_000,
  coach: { token: 'coach-fixture', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 },
  personal: { token: 'personal-fixture', expiresAt: Date.now() + 600_000, reviewer: { key: 'milo', label: 'Milo', first: 'Milo', title: 'Coach', head: false } },
  defaultPin: false, suggestChange: false, clockNotice: null, ...over,
});
const noticeKind = (): string | undefined => (clockNotice.peek() as { kind?: string } | null)?.kind;
afterEach(() => { vi.restoreAllMocks(); endCoachSession(); resetRosterModes(); reviewerSession.value = null; elevation.value = null; clockNotice.value = null; sessionStorage.clear(); });

describe('item 6: one PIN lands in Coach Mode (flag on)', () => {
  it('server says coachMode: the iPad is in Coach Mode as that coach right after the one sign-in', async () => {
    vi.spyOn(api, 'coachLogin').mockResolvedValue(login({ coachMode: true }) as never);
    expect((await signInCoach('milo', '5917')).ok).toBe(true);
    expect(coachModeOn.value).toBe(true);
    expect(elevation.value?.token).toBe('coach-fixture');
    expect(reviewerSession.value?.reviewer?.key).toBe('milo');
  });
  it('flag off (LIVE): unchanged, the iPad opens in Student Mode (Gabe 23 Nov)', async () => {
    vi.spyOn(api, 'coachLogin').mockResolvedValue(login() as never);
    await signInCoach('milo', '5917');
    expect(coachModeOn.value).toBe(false);
  });
});

describe('item 6: the Clock in ask once per sign-in', () => {
  it('sign-in shows it; Coach Mode re-entries the same day do not; the menu always does', () => {
    showClockNotice({ kind: 'ask', name: 'Milo' }, 'milo', null, { signIn: true });
    expect(noticeKind()).toBe('ask');
    clockNotice.value = null;
    showClockNotice({ kind: 'ask', name: 'Milo' }, 'milo', null); // Coach Mode PIN / star menu -> no prompt
    expect(clockNotice.value).toBeNull();
    showClockNotice({ kind: 'ask', name: 'Milo' }, 'milo', null, { force: true }); // menu Clock in
    expect(noticeKind()).toBe('ask');
    clockNotice.value = null;
    showClockNotice({ kind: 'ask', name: 'Kai' }, 'kai', null); // another coach's first Coach Mode today still asks
    expect(noticeKind()).toBe('ask');
  });
});
