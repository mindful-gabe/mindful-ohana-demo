/** @vitest-environment happy-dom */
// Incident 17 Nov 2026 (7:28 PM HST): the iPad showed "Could not load the roster." for today (Tue) with no reason.
// Regression: a roster shaped like that day's (3 Tuesday classes, coach walk-ins with "See Coach Note" and no
// enrollment, a Zapier placeholder drop-in, a trial with only a name text) loads after the last class with all classes
// locked; a busy answer (429 / 5xx) is retried once; the error message now carries a reason code.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RosterResponse, RosterRow } from '../src/api';
import { zonedTimeToMs } from '../src/domain/dates';
import { setClock } from '../src/lib/clock';

const D = '2026-11-17';
const C = [
  { id: 'recC04aaaaaaaaaaaa', label: 'Tue 3:10pm Mini Ninjas', code: 'ID_04' },
  { id: 'recC05aaaaaaaaaaaa', label: 'Tue 4pm Samurai Squad', code: 'ID_05' },
  { id: 'recC06aaaaaaaaaaaa', label: 'Tue 5:05pm Mini Ninjas', code: 'ID_06' },
];
function row(i: number, classId: string, over: Partial<RosterRow> = {}): RosterRow {
  return {
    age: 7, className: null, id: `recRow${String(i).padStart(11, '0')}`, gymId: 'mima', isTest: false, date: D, classId,
    studentId: `recStu${String(i).padStart(11, '0')}`, studentName: `Kid ${i}`, firstName: 'Kid', soundsLike: null, prefers: null,
    photos: [], rank: 'White Belt, 1 Gray Stripe', role: 'student', enrollmentId: `recEnr${String(i).padStart(11, '0')}`,
    presents60ThisEnrollment: 5, presents60AnyClass: 6, attendanceDetail: 'Regular', zapierName: null, present: true, absent: false,
    ...over,
  } as RosterRow;
}
function tuesday(): RosterResponse {
  const rows: RosterRow[] = [];
  let i = 0;
  for (const c of C) for (let k = 0; k < 14; k++) rows.push(row(++i, c.id));
  // the rows added that afternoon
  rows.push(row(++i, C[1].id, { attendanceDetail: 'See Coach Note', enrollmentId: null, age: null, presents60ThisEnrollment: null }));
  rows.push(row(++i, C[1].id, { attendanceDetail: 'Drop In', studentName: 'Ω.PLACEHOLDER STUDENT', zapierName: 'Walk-in Kid', enrollmentId: null, present: false }));
  rows.push(row(++i, C[0].id, { attendanceDetail: 'Trial', studentId: null, enrollmentId: null, zapierName: 'Trial Kid (Mom 808)', age: null }));
  return { gymId: 'mima', date: D, classes: C.map((c) => ({ ...c, dayOfWeek: 'Tuesday', ageGroup: null, rosterChangeCount: 0 })), rows } as RosterResponse;
}

async function boot(hhmm: string, locked: boolean) {
  vi.resetModules();
  const now = zonedTimeToMs(D, hhmm);
  setClock(() => now);
  vi.setSystemTime(now);
  localStorage.clear();
  if (locked) localStorage.setItem('mima.v15.lockedClasses', JSON.stringify(C.map((c) => `${D}|${c.id}`)));
  await (await import('idb-keyval')).clear();
  const { api, ApiError } = await import('../src/api');
  const store = await import('../src/state/store');
  const rm = await import('../src/state/rosterMode');
  rm.startRosterModes();
  store.setRosterRetryMs(1);
  store.today.value = D;
  store.selectedDate.value = D;
  store.openOnUpcomingClass();
  return { api, store, ApiError };
}

describe('incident 17 Nov 2026: today’s roster after the last class', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  for (const hhmm of ['16:37', '19:28', '19:35'])
    for (const locked of [false, true])
      it(`loads a Tuesday-shaped roster at ${hhmm} HST (all classes locked: ${locked})`, async () => {
        const { api, store } = await boot(hhmm, locked);
        vi.spyOn(api, 'getRoster').mockResolvedValue(tuesday());
        await store.loadRoster();
        expect(store.loadState.value).toBe('ready');
        expect(store.loadMessage.value).toBeNull();
        expect(store.classes.value).toHaveLength(3);
        expect(store.activeClassId.value).toBe(hhmm === '16:37' ? C[1].id : C[2].id);
      });

  it('retries once after a server error (502) and then loads', async () => {
    const { api, store, ApiError } = await boot('19:28', true);
    const spy = vi.spyOn(api, 'getRoster').mockRejectedValueOnce(new ApiError(502, 'bad_gateway', 'busy')).mockResolvedValueOnce(tuesday());
    await store.loadRoster();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(store.loadState.value).toBe('ready');
  });

  it('a rate limit that persists shows a reason code, not the bare message', async () => {
    const { api, store, ApiError } = await boot('19:28', true);
    const spy = vi.spyOn(api, 'getRoster').mockRejectedValue(new ApiError(429, 'too_many_requests', 'slow down'));
    await store.loadRoster();
    // Gemini review of v1.14.44 (4.1): 429 / 503 are retried inside the HTTP adapter only (no 2 x 3 multiplication).
    expect(spy).toHaveBeenCalledTimes(1);
    expect(store.loadState.value).toBe('error');
    expect(store.loadMessage.value).toContain('(429 too_many_requests)');
  });

  it('a 4xx is not retried and names its status', async () => {
    const { api, store, ApiError } = await boot('19:28', false);
    const spy = vi.spyOn(api, 'getRoster').mockRejectedValue(new ApiError(400, 'bad_request', 'x'));
    await store.loadRoster();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(store.loadMessage.value).toBe('Could not load the roster (400 bad_request).');
  });

  it('an exception inside the app is labelled "app error" and a bad saved copy does not mask it', async () => {
    const { api, store } = await boot('19:28', false);
    vi.spyOn(api, 'getRoster').mockResolvedValue({ gymId: 'mima', date: D, classes: null, rows: [] } as unknown as RosterResponse);
    await store.loadRoster();
    expect(store.loadState.value).toBe('error');
    expect(store.loadMessage.value).toMatch(/^Could not load the roster \(app error: \w+; [A-Za-z0-9 .]+\)\.$/);
  });
});
