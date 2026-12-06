/** @vitest-environment happy-dom */
// v1.14.115: Mindful Ohana attendance history. FAMILY_FLAG_ATTENDANCE_HISTORY now follows the TEST-first rule (TEST on, LIVE off
// until Gabe says go), and the child screen's history card shows rates per class, the classes grouped by month, 20 at a time.
// Made-up records; no network.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../../server/config.mjs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChildAttendanceHistory } from '../../src/family/api';
import { AttendanceHistoryCard } from '../../src/family/AttendanceHistoryCard';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig } from '../../server/family/config.mjs';

const SECRET = 'c'.repeat(48);
function history(n: number): ChildAttendanceHistory {
  const records = Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.parse('2026-11-24T12:00:00Z') - i * 3 * 86_400_000).toISOString().slice(0, 10);
    return { id: `r${i}`, date: d, classId: 'c1', className: 'Samurai Squad', scope: 'c1', status: (i % 5 === 0 ? 'absent' : i % 7 === 0 ? 'unmarked' : 'present') as 'present' | 'absent' | 'unmarked', tag: i === 3 ? 'Make-up' : null };
  });
  return {
    scopes: [
      { key: 'all', label: 'All classes', kind: 'all', rate: { percent: 82, attended: 18, possible: 22, makeups: 0, since: null } },
      { key: 'c1', label: 'Samurai Squad', kind: 'class', rate: { percent: 82, attended: 18, possible: 22, makeups: 1, since: '2026-09-02' } },
      { key: 'c2', label: 'Mini Ninjas', kind: 'class', rate: { percent: 0, attended: 0, possible: 0, makeups: 0, since: null } },
    ],
    records, truncated: false, fullFrom: null,
  };
}
let host: HTMLElement | null = null;
afterEach(async () => { if (host) { await act(async () => render(null, host!)); host.remove(); host = null; } });

describe('FAMILY_FLAG_ATTENDANCE_HISTORY (v1.14.115)', () => {
  it('unset: TEST on, production off; explicit wins', () => {
    const base = { FAMILY_SESSION_SECRET: SECRET, FAMILY_ENABLED: '1' };
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'test' }).flags.attendanceHistory).toBe(true);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'production', FAMILY_DIRECTORY: 'airtable', AIRTABLE_PAT: 'patFAKEhist.' + 'a'.repeat(64), AIRTABLE_BASE_ID: LIVE_BASE_ID }).flags.attendanceHistory).toBe(false);
    expect(loadFamilyConfig({ ...base, FAMILY_PROFILE: 'test', FAMILY_FLAG_ATTENDANCE_HISTORY: '0' }).flags.attendanceHistory).toBe(false);
  });
});

describe('attendance history card', () => {
  it('rates per class (a class with nothing possible is left out), months, 20 at a time, the Not-marked rule', async () => {
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(AttendanceHistoryCard, { childId: 's1', history: history(30) }), host!));
    const rates = host.querySelector('[data-testid=attendance-rates]')!.textContent!;
    expect(rates).toMatch(/Samurai Squad\s*82%\s*18 of 22 · \+1 make-up · since/);
    expect(rates).not.toMatch(/Mini Ninjas|All classes/);
    expect(host.querySelectorAll('.f-hist__month h3').length).toBeGreaterThanOrEqual(2);
    expect(host.querySelectorAll('.f-enr')).toHaveLength(20);
    expect(host.textContent).toMatch(/Not marked/);
    expect(host.textContent).toMatch(/never count against percentages/);
    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid=attendance-more]')!.click(); });
    expect(host.querySelectorAll('.f-enr')).toHaveLength(30);
    expect(host.querySelector('[data-testid=attendance-more]')).toBeNull();
  });
  it('no records: nothing', async () => {
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(AttendanceHistoryCard, { childId: 's1', history: history(0) }), host!));
    expect(host.innerHTML).toBe('');
  });
});
