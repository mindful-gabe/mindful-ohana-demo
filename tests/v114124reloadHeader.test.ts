/** @vitest-environment happy-dom */
// v1.14.124 (TEST review, 28 Nov): after a reload (1) the header said "Coach Mode" without the coach's name, and (2) the open-item
// counts were blank for a few seconds. Now the name comes back with the resumed Coach Mode session (display only, tied to that
// session's token) and the last known counts show until fresh ones load. Made-up sessions; no network.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import * as store from '../src/state/store';
import * as rm from '../src/state/rosterMode';
import * as cr from '../src/state/coachResume';
import { coachModeLabel, resumedCoachFirst, signedInCoachFirst } from '../src/state/coachName';
import { reviewerSession } from '../src/state/review';
import { officeStatus } from '../src/state/office';
import { OPEN_ITEMS_LAST_KEY, OPEN_ITEMS_LAST_MAX_MS, lastOpenItems, openItems, readLastOpenItems } from '../src/state/openItems';

afterEach(() => {
  sessionStorage.clear();
  rm.clearCoachModeQuietly();
  store.elevation.value = null;
  reviewerSession.value = null;
  resumedCoachFirst.value = null;
  lastOpenItems.value = null;
});

describe('coach name after a reload', () => {
  it('the resumed Coach Mode session keeps "Coach Mode · Milo"; the name is never applied to another session', () => {
    const now = Date.now();
    store.deviceSession.value = { token: 'dev1', role: 'device', gymId: 'mima', expiresAt: now + 3600_000 } as never;
    store.elevation.value = { token: 'coach1', role: 'coach', gymId: 'mima', expiresAt: now + 3600_000 } as never;
    reviewerSession.value = { token: 'pers1', expiresAt: now + 600_000, reviewer: { key: 'milo', label: 'Coach Milo', title: 'Coach', first: 'Milo', head: false } };
    rm.startCoachSession();
    expect(coachModeLabel(signedInCoachFirst.value)).toBe('Coach Mode · Milo');
    expect(cr.saveCoachResume(now)).toBe(true);
    // the reload: memory is gone (the personal session lives in memory only)
    rm.clearCoachModeQuietly();
    store.elevation.value = null;
    reviewerSession.value = null;
    expect(cr.restoreCoachResume(now + 5_000)).toBe(true);
    expect((store.elevation.value as { token?: string } | null)?.token).toBe('coach1');
    expect(coachModeLabel(signedInCoachFirst.value)).toBe('Coach Mode · Milo');
    // a different Coach Mode session (someone else signs in) never inherits the saved name
    store.elevation.value = { token: 'coach2', role: 'coach', gymId: 'mima', expiresAt: now + 3600_000 } as never;
    expect(coachModeLabel(signedInCoachFirst.value)).toBe('Coach Mode');
  });
});

describe('open-item counts after a reload', () => {
  it('shows the last known counts (marked stale) until every source has loaded; nothing on a first-ever load', () => {
    const now = Date.now();
    expect(readLastOpenItems(now)).toBeNull();
    sessionStorage.setItem(OPEN_ITEMS_LAST_KEY, JSON.stringify({ at: now - 60_000, total: 12, parts: [{ key: 'texts', label: 'Texts to review', count: 3 }, { key: 'checkins', label: 'Check-ins', count: 9 }] }));
    lastOpenItems.value = readLastOpenItems(now);
    officeStatus.value = null; // right after a reload: nothing loaded yet
    const o = openItems.value;
    expect(o).toMatchObject({ ready: true, stale: true, total: 12 });
    expect(o.parts.find((p) => p.key === 'checkins')?.count).toBe(9);
    // no saved counts: still no number until loaded
    lastOpenItems.value = null;
    expect(openItems.value.ready).toBe(false);
  });
  it('old or broken saved counts are ignored', () => {
    const now = Date.now();
    sessionStorage.setItem(OPEN_ITEMS_LAST_KEY, JSON.stringify({ at: now - OPEN_ITEMS_LAST_MAX_MS - 1, total: 5, parts: [] }));
    expect(readLastOpenItems(now)).toBeNull();
    sessionStorage.setItem(OPEN_ITEMS_LAST_KEY, '{not json');
    expect(readLastOpenItems(now)).toBeNull();
    sessionStorage.setItem(OPEN_ITEMS_LAST_KEY, JSON.stringify({ at: now, total: 'x', parts: [] }));
    expect(readLastOpenItems(now)).toBeNull();
  });
});
