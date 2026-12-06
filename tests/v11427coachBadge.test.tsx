/** @vitest-environment happy-dom */
// v1.14.27 (Gabe 22 Nov 2026, item 4): "Coach Mode · <Name>" for the signed-in coach, on every screen in Coach Mode (roster
// header, Student details, Admin). The name comes from the coach's personal session, or from the Coach passcode dialog when
// the coach typed their own passcode; the shared numeric coach PIN names nobody ("Coach Mode"). Mock data only.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { coachModeLabel, signedInCoachFirst } from '../src/state/coachName';
import { reviewerSession } from '../src/state/review';
import { elevation } from '../src/state/store';
import { coachModeOn, coachSessionUntil } from '../src/state/rosterMode';
import { CoachModeButton } from '../src/ui/Header';
import { readFileSync } from 'node:fs';

const later = () => Date.now() + 60_000;
afterEach(() => {
  reviewerSession.value = null;
  elevation.value = null;
  coachSessionUntil.value = 0;
});

describe('v1.14.27 Coach Mode · <Name>', () => {
  it('the label uses a middle dot; no name = plain "Coach Mode"', () => {
    expect(coachModeLabel('Gabe')).toBe('Coach Mode · Gabe');
    expect(coachModeLabel(null)).toBe('Coach Mode');
  });
  it('the name comes from the personal session, else from the Coach passcode dialog; the shared PIN names nobody', () => {
    expect(signedInCoachFirst.value).toBeNull();
    elevation.value = { token: 't', role: 'coach', gymId: 'g', expiresAt: later() };
    expect(signedInCoachFirst.value).toBeNull(); // shared numeric coach PIN
    elevation.value = { token: 't', role: 'coach', gymId: 'g', expiresAt: later(), who: { key: 'milo', first: 'Milo', title: 'Coach' } };
    expect(signedInCoachFirst.value).toBe('Milo');
    reviewerSession.value = { token: 'p', expiresAt: later(), reviewer: { key: 'gabe', label: 'Head Coach Gabe', title: 'Head Coach', first: 'Gabe', head: true } } as never;
    expect(signedInCoachFirst.value).toBe('Gabe'); // the personal session wins
  });
  it('the roster header badge reads "Coach Mode · Gabe" in Coach Mode', async () => {
    reviewerSession.value = { token: 'p', expiresAt: later(), reviewer: { key: 'gabe', label: 'Head Coach Gabe', title: 'Head Coach', first: 'Gabe', head: true } } as never;
    elevation.value = { token: 't', role: 'coach', gymId: 'g', expiresAt: later() };
    coachSessionUntil.value = later();
    const host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => render(<CoachModeButton />, host));
    expect(coachModeOn.value).toBe(true);
    expect(host.querySelector('.coach-mode-btn__text b')?.textContent).toBe('Coach Mode · Gabe');
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe('Coach Mode · Gabe is on.');
    await act(async () => render(null, host));
    host.remove();
  });
  it('Student details and Admin use the same label', () => {
    expect(readFileSync('src/ui/AttendanceViews.tsx', 'utf8')).toMatch(/coachModeLabel\(signedInCoachFirst\.value\)/);
    expect(readFileSync('src/admin/AdminApp.tsx', 'utf8')).toMatch(/data-testid="admin-coach-badge">\{coachModeLabel\(signedInCoachFirst\.value\)\}/);
  });
});
