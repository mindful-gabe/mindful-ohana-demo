/** @vitest-environment happy-dom */
// Gemini review of v1.14.44, the High findings (v1.14.48): sign-out / lock clears Coach Mode, the Office session and Office
// data; the one-sign-in Office unlock is ignored after the screen closed and never reopens an Office locked for no use; the
// per-device request brake is scoped to the wifi IP, checked first and cannot be dodged by dropping / rotating the device id;
// the limiter never wipes live buckets; synced marks update the saved copy of their date; no 6x retry. No real PINs here.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { createIpLimiter, createDeviceKeyer, DEVICES_PER_IP, IP_LIMIT, hashPin, loadSecureConfig, createSecureHandler, memoryStore } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { retentionStudentOf, RET_STU } from '../server/retention.mjs';
import { api } from '../src/api';
import type { RosterResponse, RosterRow } from '../src/api';
import { HttpProxyAdapter } from '../src/api/http/httpAdapter';
import { ADMIN_BUSY_RETRY_MS, requestAdmin } from '../src/admin/api';
import { useOfficeFromSession } from '../src/admin/officeAutoUnlock';
import { clearOfficeLock, lockOfficeIfExpired, officeLockedNote, OFFICE_LOCKED_TEXT } from '../src/admin/officeSession';
import { rankByNamePrefix } from '../src/domain/searchRank';
import { loadCachedRoster, patchCachedRow, saveRoster } from '../src/platform/rosterCache';
import { officeAdminSession } from '../src/state/adminSession';
import '../src/state/lockCleanup';
import { officeData } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { coachModeOn, coachSessionUntil } from '../src/state/rosterMode';
import { deviceSession, lock } from '../src/state/store';

const later = () => Date.now() + 5 * 60_000;
let host: HTMLDivElement | null = null;
async function mount(node: preact.ComponentChild) {
  host = document.createElement('div');
  document.body.appendChild(host);
  await act(async () => render(node, host!));
  return host;
}
afterEach(async () => {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
    host = null;
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  officeAdminSession.value = null;
  reviewerSession.value = null;
  deviceSession.value = null;
  officeLockedNote.value = null;
  coachSessionUntil.value = 0;
  ADMIN_BUSY_RETRY_MS.splice(0, ADMIN_BUSY_RETRY_MS.length, 1_200, 3_000);
  HttpProxyAdapter.BUSY_RETRY_MS = [1_200, 3_000];
});

describe('1.1 lock / sign-out clears the coach and Office sessions', () => {
  it('lock() ends Coach Mode, the personal + Office sessions and Office data', () => {
    deviceSession.value = { token: 'dev-t', role: 'device', gymId: 'mima', expiresAt: later() } as never;
    coachSessionUntil.value = Date.now() + 60_000;
    reviewerSession.value = { token: 'demo-reviewer-gabe', expiresAt: later(), reviewer: { key: 'gabe' } } as never;
    officeAdminSession.value = { token: 'adm', role: 'admin', gymId: 'mima', expiresAt: later() } as never;
    officeData.value = { people: [] } as never;
    lock();
    expect(deviceSession.value).toBeNull();
    expect(coachSessionUntil.value).toBe(0);
    expect(coachModeOn.value).toBe(false);
    expect(reviewerSession.value).toBeNull();
    expect(officeAdminSession.value).toBeNull();
    expect(officeData.value).toBeNull();
  });
});

function Probe(p: { personal: string | null; seen: string[] }) {
  const s = useOfficeFromSession(p.personal);
  p.seen.push(s);
  return <i>{s}</i>;
}

describe('1.2 one-sign-in Office unlock', () => {
  it('starts as "trying" (no PIN pad flash) and an answer after the screen closed is ignored', async () => {
    let resolve!: (v: unknown) => void;
    const spy = vi.spyOn(api as unknown as { officeFromSession: (p: string) => Promise<unknown> }, 'officeFromSession').mockImplementation(() => new Promise((r) => (resolve = r)));
    const seen: string[] = [];
    await mount(<Probe personal="demo-reviewer-gabe" seen={seen} />);
    expect(seen[0]).toBe('trying');
    expect(spy).toHaveBeenCalledTimes(1);
    await act(async () => render(null, host!));
    await act(async () => resolve({ token: 'adm', role: 'admin', gymId: 'mima', expiresAt: later() }));
    expect(officeAdminSession.value).toBeNull();
  });
  it('an answer after the device signed out is ignored', async () => {
    deviceSession.value = { token: 'dev-1', role: 'device', gymId: 'mima', expiresAt: later() } as never;
    let resolve!: (v: unknown) => void;
    vi.spyOn(api as unknown as { officeFromSession: (p: string) => Promise<unknown> }, 'officeFromSession').mockImplementation(() => new Promise((r) => (resolve = r)));
    await mount(<Probe personal="demo-reviewer-gabe" seen={[]} />);
    deviceSession.value = null;
    await act(async () => resolve({ token: 'adm', role: 'admin', gymId: 'mima', expiresAt: later() }));
    expect(officeAdminSession.value).toBeNull();
  });
  it('Office locked for no use: no auto-unlock until a PIN clears the lock', async () => {
    officeAdminSession.value = { token: 'adm', role: 'admin', gymId: 'mima', expiresAt: Date.now() - 1 } as never;
    expect(lockOfficeIfExpired()).toBe(true);
    expect(officeAdminSession.value).toBeNull();
    expect(officeLockedNote.value).toBe(OFFICE_LOCKED_TEXT);
    const spy = vi.spyOn(api as unknown as { officeFromSession: (p: string) => Promise<unknown> }, 'officeFromSession');
    const seen: string[] = [];
    await mount(<Probe personal="demo-reviewer-gabe" seen={seen} />);
    expect(seen.every((s) => s === 'idle')).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    clearOfficeLock();
    expect(officeLockedNote.value).toBeNull();
  });
  it('a live Office session is not locked', () => {
    officeAdminSession.value = { token: 'adm', role: 'admin', gymId: 'mima', expiresAt: later() } as never;
    expect(lockOfficeIfExpired()).toBe(false);
    expect(officeAdminSession.value).not.toBeNull();
  });
});

describe('3.2 per-device request brake', () => {
  const pin = String(1000 + Math.floor(Math.random() * 9000));
  const cfg = () => loadSecureConfig({ AIRTABLE_PAT: 'patFAKEunitTestG44.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin(pin), MIMA_COACH_PIN_HASH: hashPin(pin + '7'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production' });
  const handler = () => createSecureHandler(cfg(), { store: memoryStore(), now: () => 1_000_000, log: () => {} });
  const call = (h: ReturnType<typeof handler>, dev: string | null, ip = '9.9.9.9') =>
    h(new Request('http://x.test/api/health', { headers: { Origin: 'http://x.test', ...(dev ? { 'X-Mima-Device': dev } : {}) } }), { ip });

  it('one flooding iPad is braked without using up the studio wifi allowance; 429 says when to retry', async () => {
    const h = handler();
    let last: Response | null = null;
    for (let i = 0; i < IP_LIMIT.perMinute + 50; i++) last = await call(h, 'floodfloodflood0001');
    expect(last!.status).toBe(429);
    expect(last!.headers.get('Retry-After')).toBe('30');
    expect((await last!.json()).code).toBe('device_rate');
    expect((await call(h, 'quietquietquiet0002')).status).toBe(200);
  });
  it('requests with no / a malformed device id share one bucket per wifi IP', async () => {
    const h = handler();
    const st: number[] = [];
    for (let i = 0; i < IP_LIMIT.perDevicePerMinute / 2 + 1; i++) st.push((await call(h, null)).status, (await call(h, 'bad id')).status);
    expect(st.at(-1)).toBe(429);
    // another wifi is not affected
    expect((await call(h, null, '8.8.8.8')).status).toBe(200);
  });
  it('rotating device ids: past the per-IP cap they fall into the shared "none" bucket', () => {
    const key = createDeviceKeyer({ now: () => 5 });
    const keys = Array.from({ length: DEVICES_PER_IP + 5 }, (_, i) => key('1.2.3.4', `rotate${String(i).padStart(12, '0')}`));
    expect(new Set(keys.slice(0, DEVICES_PER_IP)).size).toBe(DEVICES_PER_IP);
    expect(keys.slice(DEVICES_PER_IP).every((k) => k === 'dev:1.2.3.4:none')).toBe(true);
    expect(key('5.6.7.8', 'rotate000000000000')).toBe('dev:5.6.7.8:rotate000000000000');
  });
  it('many keys never wipe a live bucket (only expired, then least recently used ones go)', () => {
    let t = 0;
    const allow = createIpLimiter({ now: () => t, perMinute: 3, maxKeys: 10 });
    for (let i = 0; i < 3; i++) allow('auth:busy');
    expect(allow('auth:busy')).toBe(false);
    for (let i = 0; i < 30; i++) {
      t++;
      allow(`dev:x:${i}`);
      allow('auth:busy'); // still used: stays
    }
    expect(allow('auth:busy')).toBe(false);
    expect(allow.size()).toBeLessThanOrEqual(10);
  });
});

describe('2.1 busy retries', () => {
  it('auth_rate / device_rate 429s are not retried by the HTTP adapter', async () => {
    HttpProxyAdapter.BUSY_RETRY_MS = [1, 1];
    for (const code of ['auth_rate', 'device_rate', 'ip_rate']) {
      let n = 0;
      vi.stubGlobal('fetch', async () => (n++, new Response(JSON.stringify({ error: 'too_many_requests', code }), { status: 429 })));
      await new HttpProxyAdapter('', 'mima').listLostItems('tok').catch(() => null);
      expect(n).toBe(1);
    }
  });
  it('/admin-api reads retry a busy answer twice and send the device id', async () => {
    ADMIN_BUSY_RETRY_MS.splice(0, 2, 1, 1);
    deviceSession.value = { token: 'dev-t', role: 'device', gymId: 'mima', expiresAt: later() } as never;
    const seen: Array<Record<string, string>> = [];
    let n = 0;
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => (seen.push(init.headers as never), ++n < 3 ? new Response('{}', { status: 503 }) : new Response('{"ok":1}', { status: 200 })));
    expect(await requestAdmin<{ ok: number }>('billing', { coachToken: 'c' })).toEqual({ ok: 1 });
    expect(n).toBe(3);
    expect(seen[0]['X-Mima-Device']).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    n = 0;
    vi.stubGlobal('fetch', async () => (n++, new Response('{}', { status: 403 })));
    await expect(requestAdmin('billing', { coachToken: 'c' })).rejects.toMatchObject({ status: 403 });
    expect(n).toBe(1);
  });
});

describe('4.1 synced marks update the saved copy of their date', () => {
  const D = '2026-11-16';
  const row = (id: string, present: boolean): RosterRow =>
    ({ id, gymId: 'mima', isTest: false, date: D, classId: 'recC01aaaaaaaaaaaa', studentId: 'recS' + id, studentName: 'Kid ' + id, firstName: 'Kid', photos: [], role: 'student', present, absent: !present, attendanceDetail: 'Regular' }) as unknown as RosterRow;
  it('patches the row, keeps the copy\'s server time', async () => {
    const data = { gymId: 'mima', date: D, classes: [{ id: 'recC01aaaaaaaaaaaa', label: 'Mon 4pm', code: 'ID_01', dayOfWeek: 'Monday', ageGroup: null, rosterChangeCount: 0 }], rows: [row('r1', false), row('r2', false)] } as unknown as RosterResponse;
    await saveRoster('mima', data, { appVersion: 't', origin: 'network', now: 1234 });
    expect(await patchCachedRow('mima', row('r2', true), { appVersion: 't' })).toBe(true);
    const saved = await loadCachedRoster('mima', D);
    expect(saved?.savedAt).toBe(1234);
    expect(saved?.data.rows.find((r) => r.id === 'r2')?.present).toBe(true);
    expect(saved?.data.rows.find((r) => r.id === 'r1')?.present).toBe(false);
    expect(await patchCachedRow('mima', row('zz', true), { appVersion: 't' })).toBe(false);
    expect(await patchCachedRow('mima', { ...row('r1', true), date: '2026-11-02' }, { appVersion: 't' })).toBe(false);
  });
});

describe('5.1 / 5.2', () => {
  it('a blank enrolled? is not enrolled, even with a stale "Active Student" tag', () => {
    const s = retentionStudentOf({ id: 'recX', fields: { [RET_STU.type]: ['Active Student'], [RET_STU.name]: 'A B' } });
    expect(s.active).toBe(false);
    expect(retentionStudentOf({ id: 'recY', fields: { [RET_STU.enrolled]: 'Yes', [RET_STU.name]: 'A B' } }).active).toBe(true);
  });
  it('multi-word walk-in search ranks "Mika H" first', () => {
    const names = ['Jamie Mitchell', 'Hana Mika', 'Mika Hale', 'Mika Ono', 'Milo Hart'];
    expect(rankByNamePrefix(names, 'Mika H', (n) => n)[0]).toBe('Mika Hale');
    expect(rankByNamePrefix(names, 'mi', (n) => n).slice(0, 3)).toEqual(['Mika Hale', 'Mika Ono', 'Milo Hart']);
  });
});
