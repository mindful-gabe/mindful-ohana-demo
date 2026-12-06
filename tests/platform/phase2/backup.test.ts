// Platform phase 2: nightly backup design (server/backup.mjs, netlify/functions/nightly-backup.mjs). OFF by default,
// GET-only, five allow-listed tables, gzipped JSON in Netlify Blobs, 30 days kept. No network: fake fetch + fake blobs.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
// @ts-expect-error plain .mjs server module
import { BACKUP_TABLES, KEEP_DAYS, backupEnabled, createBackupReader, readSnapshot, runBackup, snapshotKey } from '../../../server/backup.mjs';

const TEST_BASE = 'appDemoQQnVtsJJwI';
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID as LIVE_BASE } from '../../../server/config.mjs';

function fakeAirtable({ missing = [] as string[] } = {}) {
  const calls: { url: string; method: string }[] = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    calls.push({ url, method: String(init?.method) });
    const u = new URL(url);
    const table = u.pathname.split('/')[3];
    if (missing.includes(table)) return new Response('{"error":"NOT_FOUND"}', { status: 404 });
    const offset = u.searchParams.get('offset');
    const page = offset ? 2 : 1;
    const records = [{ id: `rec${table.slice(3, 9)}${page}000000`.slice(0, 17), createdTime: '2026-11-18T00:00:00.000Z', fields: { fldDemoqORzkuSWDt: `Sample ${page}` } }];
    return new Response(JSON.stringify(page === 1 ? { records, offset: 'next' } : { records }), { status: 200 });
  };
  return { calls, fetchImpl };
}

function fakeBlobs() {
  const m = new Map<string, Uint8Array>();
  return {
    m,
    set: async (k: string, v: Uint8Array) => void m.set(k, v),
    list: async ({ prefix }: { prefix: string }) => ({ blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
    delete: async (k: string) => void m.delete(k),
  };
}

describe('nightly backup', () => {
  it('v1.14.18 (Gabe t387u): ON by default; MIMA_NIGHTLY_BACKUP=0 or MIMA_FLAG_DEFAULTS=0 turns it off', () => {
    expect(backupEnabled({})).toBe(true);
    expect(backupEnabled({ MIMA_NIGHTLY_BACKUP: '0' })).toBe(false);
    expect(backupEnabled({ MIMA_FLAG_DEFAULTS: '0' })).toBe(false);
    expect(backupEnabled({ MIMA_NIGHTLY_BACKUP: 'yes', MIMA_FLAG_DEFAULTS: '0' })).toBe(false);
    expect(backupEnabled({ MIMA_NIGHTLY_BACKUP: '1' })).toBe(true);
  });

  it('the five core tables, including Billing_Memberships tblDemojwblTISjAy', () => {
    expect(BACKUP_TABLES.map((t: { name: string }) => t.name)).toEqual(['Students', 'Enrollments', 'Current_Attendances', 'Guardians', 'Billing_Memberships']);
    expect(BACKUP_TABLES.find((t: { name: string }) => t.name === 'Billing_Memberships').id).toBe('tblDemojwblTISjAy');
  });

  it('reads with GET only, every page, and refuses tables outside the list and the LIVE base on the test profile', async () => {
    const a = fakeAirtable();
    const read = createBackupReader({ baseId: TEST_BASE, profile: 'test', pat: 'patFAKE', fetchImpl: a.fetchImpl, sleep: async () => undefined });
    const r = await read('tblDemoYbCKcAQWGf');
    expect(r.records).toHaveLength(2);
    expect(r.complete).toBe(true);
    expect(a.calls.every((c) => c.method === 'GET')).toBe(true);
    await expect(read('tblDemoxgxWsxKtdK')).rejects.toThrow('table_not_in_backup_list');
    const live = createBackupReader({ baseId: LIVE_BASE, profile: 'test', pat: 'patFAKE', fetchImpl: a.fetchImpl, sleep: async () => undefined });
    await expect(live('tblDemoYbCKcAQWGf')).rejects.toThrow(/LIVE/);
  });

  it('writes one gzipped JSON snapshot per day, tolerates a missing table, keeps 30 days', async () => {
    const a = fakeAirtable({ missing: ['tblDemojwblTISjAy'] });
    const readTable = createBackupReader({ baseId: TEST_BASE, profile: 'test', pat: 'patFAKE', fetchImpl: a.fetchImpl, sleep: async () => undefined });
    const blobs = fakeBlobs();
    const now = Date.UTC(2026, 10, 18, 13, 30);
    for (const d of ['2026-10-01', '2026-10-18', '2026-10-19', '2026-11-17']) blobs.m.set(snapshotKey(d), new Uint8Array([1]));
    const logs: string[] = [];
    const sum = await runBackup({ readTable, blobs, now, profile: 'test', log: (s: string) => logs.push(s) });
    expect(sum.day).toBe('2026-11-18');
    expect(sum.tables.Students).toEqual({ count: 2, complete: true });
    expect(sum.tables.Billing_Memberships).toEqual({ error: 'airtable_404' });
    expect(sum.removed.sort()).toEqual(['2026-10-01', '2026-10-18']);
    expect([...blobs.m.keys()].sort()).toEqual([snapshotKey('2026-10-19'), snapshotKey('2026-11-17'), snapshotKey('2026-11-18')]);
    const snap = readSnapshot(blobs.m.get(snapshotKey('2026-11-18')));
    expect(snap).toMatchObject({ schema: 1, profile: 'test', day: '2026-11-18' });
    expect(snap.tables.Students.records).toHaveLength(2);
    expect(KEEP_DAYS).toBe(30);
    expect(logs.join('\n')).not.toMatch(/patFAKE|Sample 1/);
    expect(a.calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('the scheduled function is a no-op unless the flag is on, and has a schedule', () => {
    const src = fs.readFileSync('netlify/functions/nightly-backup.mjs', 'utf8');
    expect(src).toMatch(/if \(!backupEnabled\(env\)\)/);
    expect(src).toMatch(/schedule: '30 13 \* \* \*'/);
    const mod = fs.readFileSync('server/backup.mjs', 'utf8');
    expect(mod).not.toMatch(/method: '(POST|PATCH|PUT|DELETE)'/);
    expect(mod).not.toMatch(/attendance_code/);
  });

  it('build:netlify runs the older-Safari check', () => {
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    expect(pkg.scripts['build:netlify']).toMatch(/node scripts\/check-safari-target\.mjs dist-netlify$/);
  });
});
