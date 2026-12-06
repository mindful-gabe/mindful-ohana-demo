// Platform phase 4: the studio day follows the studio's time zone. MiMA (Pacific/Honolulu) gives exactly the numbers
// of the old fixed UTC-10 math; a DST zone (Sample Dojo, America/Denver) ends its day at its own local midnight.
import { describe, expect, it } from 'vitest';
import { hstEndOfDay as clientEndOfDay } from '../../../src/lib/hstDay';
// @ts-expect-error plain .mjs
import { hstEndOfDay, hstTodayString, sessionExpiry, signSession, verifySession } from '../../../server/secure.mjs';
// @ts-expect-error plain .mjs
import { dayIn, midnightAfter, serverStudioTz } from '../../../server/studioTime.mjs';

// The pre-phase-4 formulas, verbatim.
const OLD_OFFSET = -10 * 3600_000;
const DAY = 24 * 3600_000;
const oldClientEnd = (ms: number) => Math.floor((ms + OLD_OFFSET) / DAY) * DAY + DAY - OLD_OFFSET - 1000;
const oldServerMidnight = (ms: number) => Math.floor((ms + OLD_OFFSET) / DAY) * DAY + DAY - OLD_OFFSET;
const oldDay = (ms: number) => new Date(ms - 10 * 3600_000).toISOString().slice(0, 10);

const instants: number[] = [];
for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 2); t += 3 * 3600_000 + 17 * 60_000 + 7_000) instants.push(t);
for (const d of ['2026-11-16', '2026-03-08', '2026-11-01', '2026-12-31']) for (const off of [-1000, 0, 1000, 999]) instants.push(Date.parse(`${d}T10:00:00Z`) + off); // HST midnights

describe('studio day', () => {
  it('MiMA: identical to the old UTC-10 math at ~2,700 instants (client end of day, server midnight/end/today)', () => {
    expect(instants.length).toBeGreaterThan(2600);
    for (const t of instants) {
      expect(clientEndOfDay(t, 'Pacific/Honolulu')).toBe(oldClientEnd(t));
      expect(clientEndOfDay(t)).toBe(oldClientEnd(t)); // default = the active studio (MiMA)
      expect(midnightAfter(t)).toBe(oldServerMidnight(t));
      expect(hstEndOfDay(t)).toBe(oldServerMidnight(t) - 1000);
      expect(hstTodayString(t)).toBe(oldDay(t));
      expect(dayIn(t, 'Pacific/Honolulu')).toBe(oldDay(t));
    }
  });

  it('Sample Dojo (America/Denver): local midnight, across both DST changes; client and server agree', () => {
    const tz = 'America/Denver';
    expect(hstEndOfDay(Date.parse('2026-11-16T06:00:00-07:00'), tz)).toBe(Date.parse('2026-11-16T23:59:59-07:00'));
    expect(hstEndOfDay(Date.parse('2026-03-08T10:00:00-06:00'), tz)).toBe(Date.parse('2026-03-08T23:59:59-06:00')); // spring forward day
    expect(hstEndOfDay(Date.parse('2026-03-07T22:00:00-07:00'), tz)).toBe(Date.parse('2026-03-07T23:59:59-07:00'));
    expect(hstEndOfDay(Date.parse('2026-11-01T00:30:00-06:00'), tz)).toBe(Date.parse('2026-11-01T23:59:59-07:00')); // fall back day
    expect(hstTodayString(Date.parse('2026-11-17T06:30:00Z'), tz)).toBe('2026-11-16'); // 11:30 PM in Denver
    for (const t of instants) expect(clientEndOfDay(t, tz)).toBe(hstEndOfDay(t, tz));
  });

  it('sessions end at the studio midnight and are refused after it', () => {
    const tz = 'America/Denver';
    const now = Date.parse('2026-11-16T22:00:00-07:00');
    expect(sessionExpiry('device', now, tz)).toBe(Date.parse('2026-11-16T23:59:59-07:00'));
    const s = signSession({ role: 'device', gymId: 'sample-dojo', now, tz }, 'x'.repeat(48));
    expect(verifySession(s.token, 'x'.repeat(48), { now: now + 3600_000, gymId: 'sample-dojo', tz })).toBeTruthy();
    expect(verifySession(s.token, 'x'.repeat(48), { now: Date.parse('2026-11-17T00:00:01-07:00'), gymId: 'sample-dojo', tz })).toBeNull();
    expect(serverStudioTz({ STUDIO_ID: 'sample-dojo' })).toBe(tz);
    expect(serverStudioTz({})).toBe('Pacific/Honolulu');
  });
});
