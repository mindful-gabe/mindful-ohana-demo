import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { guardianSearchParams, searchGuardians } from '../netlify/admin/guardianDirectory';
import { featureSettings } from '../netlify/admin/featureSettings';
// @ts-expect-error existing server module is plain JavaScript
import { GUARDIAN_LINKS, NEW_GUARDIAN, SF } from '../server/mapping.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { PROFILES } from '../server/config.mjs';
import { createAdminAirtable, createAdminData, createAdminHandler } from '../netlify/functions/admin-app';
// @ts-expect-error existing server module is plain JavaScript
import { loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { GUARDIANS_TABLE, STUDENTS_TABLE } from '../server/mapping.mjs';

const guardianId = 'recDemoXcDOqBujWe';
const otherGuardianId = 'recDemoYUKDfuNvws';
const studentId = 'recDemoYetpzjqhZf';
const siblingId = 'recDemojcEQHuIyqt';
const safeEmail = 'family@example.invalid';
const safePhone = '202-555-0143';

function directory() {
  const readGuardians = vi.fn(async () => ({ complete: true, records: [
    { id: guardianId, fields: { [NEW_GUARDIAN.first]: 'María', [NEW_GUARDIAN.last]: 'Sample', [NEW_GUARDIAN.students]: [studentId] } },
    { id: otherGuardianId, fields: { [NEW_GUARDIAN.first]: 'Robin', [NEW_GUARDIAN.last]: 'Sample' } },
  ] }));
  const readStudents = vi.fn(async () => ({ complete: true, records: [
    { id: studentId, fields: { [SF.name]: 'Sample Kid Alpha', [GUARDIAN_LINKS[0]]: [guardianId] } },
    { id: siblingId, fields: { [SF.first]: 'Sample Kid', [SF.last]: 'Bravo', [GUARDIAN_LINKS[1]]: [guardianId] } },
  ] }));
  const readContacts = vi.fn(async () => [{ id: guardianId, fields: { [NEW_GUARDIAN.phone]: safePhone, [NEW_GUARDIAN.email]: safeEmail } }]);
  return { readGuardians, readStudents, readContacts };
}

describe('read-only Admin directory and settings', () => {
  it('matches guardian or student names, joins reciprocal links, and reads only selected contact fields', async () => {
    const read = directory();
    const expected = { id: guardianId, name: 'María Sample', phone: safePhone, email: safeEmail, students: ['Sample Kid Alpha', 'Sample Kid Bravo'] };
    for (const name of ['maria sample', 'Bravo', 'Kid Alpha']) {
      expect(await searchGuardians(read, { name, page: 1 })).toEqual({ contacts: [expected], total: 1, pageSize: 25 });
    }
    expect(read.readContacts).toHaveBeenCalledWith([guardianId], [NEW_GUARDIAN.phone, NEW_GUARDIAN.email]);
    expect(read.readGuardians).toHaveBeenCalledWith([NEW_GUARDIAN.first, NEW_GUARDIAN.last, NEW_GUARDIAN.students]);
    read.readContacts.mockClear();
    expect(await searchGuardians(read, { name: 'No match', page: 1 })).toMatchObject({ contacts: [], total: 0 });
    expect(await searchGuardians(read, { name: 'Sample', page: 2 })).toMatchObject({ contacts: [], total: 2 });
    expect(read.readContacts).not.toHaveBeenCalled();
  });

  it('requires a named search with valid pagination and accepts accented names', () => {
    for (const query of ['', 'name=x', 'name=Maria&name=Robin', 'name=Maria&page=0', 'name=Maria&page=1&page=2', 'name=Maria&extra=1']) {
      expect(guardianSearchParams(new URLSearchParams(query))).toBeNull();
    }
    expect(guardianSearchParams(new URLSearchParams('name=+Mar%C3%ADa++Sample+&page=3'))).toEqual({ name: 'María Sample', page: 3 });
  });

  it('isolates runtime overrides to the current site and emits only allowlisted booleans', () => {
    const env = { MIMA_OFFICE: '0', MIMA_AUTOCHARGE_ON_YES: 'true', MIMA_SOTM_WRITES: '1', UNRELATED_SETTING: 'ignore-me' };
    const result = featureSettings(env, 'test', PROFILES.test.baseId);
    const byName = new Map(result.flags.map((row) => [row.name, row]));
    expect(result.currentSite).toBe('TEST');
    expect(byName.get('MIMA_ADMIN_APP')).toMatchObject({ TEST: true, LIVE: true });
    expect(byName.get('MIMA_OFFICE')).toMatchObject({ TEST: false, LIVE: true });
    expect(byName.get('MIMA_OFFICE_TODAY')).toMatchObject({ TEST: false, LIVE: true });
    expect(byName.get('MIMA_AUTOCHARGE_ON_YES')).toMatchObject({ TEST: true, LIVE: false });
    expect(byName.get('MIMA_SOTM_WRITES')).toMatchObject({ TEST: true, LIVE: false });
    expect(JSON.stringify(result)).not.toMatch(/UNRELATED_SETTING|ignore-me/);
    expect(featureSettings({ MIMA_FLAG_DEFAULTS: '0' }, 'production', PROFILES.production.baseId)).toMatchObject({
      currentSite: 'LIVE', flags: expect.arrayContaining([expect.objectContaining({ name: 'MIMA_ADMIN_APP', TEST: true, LIVE: false })]),
    });
  });

  it('requires Admin authorization and GET for both routes and keeps settings independent of Airtable', async () => {
    const random = (size: number) => randomBytes(size).toString('base64url');
    // Structurally valid random hash fields. No actual login or PIN is needed for signed test sessions.
    const unusedHash = `scrypt:16384:8:1:${random(16)}:${random(64)}`;
    const env = {
      AIRTABLE_PROFILE: 'test', SESSION_SECRET: random(32), AIRTABLE_PAT: random(24),
      MIMA_STUDIO_PIN_HASH: unusedHash, MIMA_COACH_PIN_HASH: unusedHash, MIMA_REVIEWER_GABE_PIN_HASH: unusedHash,
    };
    const cfg = loadSecureConfig(env);
    const now = Date.parse('2026-11-20T01:55:00Z');
    const fixture = directory();
    const fetchImpl = vi.fn(async (target: RequestInfo | URL, options?: RequestInit) => {
      const url = new URL(String(target));
      if (url.origin !== 'https://api.airtable.com' || options?.method !== 'GET') throw new Error('Unexpected upstream request');
      const table = url.pathname.split('/').at(-1);
      if (table === STUDENTS_TABLE) return Response.json(await fixture.readStudents());
      if (table !== GUARDIANS_TABLE) throw new Error('Unexpected table');
      return Response.json(url.searchParams.has('filterByFormula')
        ? { records: await fixture.readContacts() } : await fixture.readGuardians());
    });
    const data = createAdminData(createAdminAirtable(cfg, fetchImpl, (run) => run()), cfg.fields.absent);
    const handler = createAdminHandler({ env, store: memoryStore(), fetchImpl, data, now: () => now });
    const session = (role: string, sub?: string) => signSession({ role, sub, now, gymId: cfg.gymId }, env.SESSION_SECRET).token;
    const request = (path: string, { personal = true, method = 'GET' } = {}) => handler(new Request(`https://mima.example/admin-api/${path}`, {
      method, headers: {
        Authorization: `Bearer ${session('device')}`,
        'X-Coach-Token': session('coach'),
        ...(personal ? { 'X-Reviewer-Token': session('reviewer', 'gabe') } : {}),
      },
    }));
    for (const path of ['guardians?name=Sample', 'feature-settings']) {
      expect((await request(path, { personal: false })).status).toBe(403);
      for (const method of ['POST', 'PATCH', 'DELETE']) {
        expect((await request(path, { method })).status).toBe(405);
      }
    }
    expect((await request('guardians?name=a')).status).toBe(400);
    const settings = await request('feature-settings');
    expect(settings.status).toBe(200);
    expect(settings.headers.get('cache-control')).toBe('no-store');
    expect(fetchImpl).not.toHaveBeenCalled();
    const contacts = await request('guardians?name=Bravo');
    expect(contacts.status).toBe(200);
    expect(contacts.headers.get('cache-control')).toBe('no-store');
    expect(await contacts.json()).toMatchObject({ contacts: [{ name: 'María Sample', phone: safePhone }], total: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});
