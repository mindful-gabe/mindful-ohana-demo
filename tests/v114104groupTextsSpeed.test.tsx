/** @vitest-environment happy-dom */
// v1.14.104 (CALAHR on TEST 1.14.95, item 17: the Group texts "Clean" list took ~20 s with only a grey skeleton). The preview keeps
// its copy of Students / Guardians / Enrollments for 5 minutes (was 60 s) and starts reading them when the screen opens; approving a
// plan still re-reads fresh. While a read is slow the step says what it is doing and counts the seconds. Fake client; no network.
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGroupTextsReader, GROUP_TEXTS_TABLE_CACHE_MS } from '../netlify/admin/groupTexts';
import { CleanProgress } from '../src/admin/GroupTexts';

function fakeClient() {
  const calls: Record<string, number> = { classes: 0, enrollments: 0, students: 0, guardians: 0 };
  const page = (key: string) => async () => { calls[key]++; return { complete: true, records: [] }; };
  return { calls, client: { adminClasses: page('classes'), adminEnrollments: page('enrollments'), adminStudents: page('students'), adminGuardians: page('guardians'), rowsBetween: page('rows') } };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => { vi.useRealTimers(); });

describe('item 17: the Clean list reads the big tables less often', () => {
  it('opening the screen (options) starts the Students / Guardians / Enrollments reads; the preview then reuses them', async () => {
    let t = Date.parse('2026-11-28T00:00:00Z');
    const { calls, client } = fakeClient();
    const reader = createGroupTextsReader(client as never, { now: () => t });
    await reader.options('2026-11-27');
    await flush();
    expect(calls).toMatchObject({ students: 1, guardians: 1, enrollments: 1 });
    await reader.preview('2026-11-27', { selections: [{ mode: 'enrollment', classIds: [] }], includeStaff: false } as never).catch(() => null);
    expect(calls).toMatchObject({ students: 1, guardians: 1, enrollments: 1 }); // reused, not read again
    t += 4 * 60_000; // 4 minutes later: still the same copy (was 60 s)
    await reader.preview('2026-11-27', { selections: [{ mode: 'enrollment', classIds: [] }], includeStaff: false } as never).catch(() => null);
    expect(calls.students).toBe(1);
    t += GROUP_TEXTS_TABLE_CACHE_MS; // past 5 minutes: read again
    await reader.preview('2026-11-27', { selections: [{ mode: 'enrollment', classIds: [] }], includeStaff: false } as never).catch(() => null);
    expect(calls.students).toBe(2);
  });
  it('approving a plan still reads fresh (the cache never decides who is texted)', async () => {
    const { calls, client } = fakeClient();
    const reader = createGroupTextsReader(client as never, { now: () => Date.now() });
    await reader.options('2026-11-27');
    await flush();
    await reader.buildSnapshot({ today: '2026-11-27', selections: [{ mode: 'enrollment', classIds: [] }] as never, includeStaff: false, template: 'x', referencedDates: [], fresh: true }).catch(() => null);
    expect(calls.students).toBe(2);
    expect(calls.guardians).toBe(2);
  });
});

describe('item 17: while it reads, the step says so and counts the seconds', () => {
  it('a status line, then the seconds, then why it can take a while', async () => {
    vi.useFakeTimers();
    const host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(CleanProgress, {}), host));
    const status = () => host.querySelector('[role=status][aria-live=polite]')!.textContent || '';
    expect(status()).toMatch(/^Checking every student and guardian for this list…$/);
    await act(async () => { vi.advanceTimersByTime(3_100); });
    expect(status()).toMatch(/… 3 s$/);
    await act(async () => { vi.advanceTimersByTime(3_000); });
    expect(status()).toMatch(/6 s The first check after a while reads the whole contact list and can take up to about 20 seconds\./);
    await act(async () => render(null, host)); host.remove();
  });
});
