// v1.14.134 (CALAHR on TEST 1.14.128, item 1, MIMA_ADD_STUDENT_PLANNED: TEST on, LIVE off): Add student on a planned (future) date
// adds an EXISTING student to that class ahead of time; the row is created unmarked (never Present ahead of the day), up to 60
// days ahead; brand-new students still need today or a past date. Made-up records (fake Airtable).
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { WALKIN, walkInToFields, walkInNote } from '../server/mapping.mjs';
import { addStudentPlannedEnabled } from '../server/addStudentPlanned.mjs';
// @ts-expect-error plain .mjs
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const TODAY = '2026-11-16';
const NOW = Date.parse('2026-11-16T22:00:00Z');
function setup(extra: Record<string, string> = {}) {
  const env = { AIRTABLE_PAT: 'patFAKEunitTest001.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', ...extra };
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg, { records: [] });
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, env.SESSION_SECRET).token;
  const req = (body: unknown) => h(new Request('http://x.test/api/attendance', { method: 'POST', headers: { Origin: 'http://x.test', 'Content-Type': 'application/json', Authorization: `Bearer ${device}`, 'X-Coach-Token': coach }, body: JSON.stringify(body) }), { ip: '1.1.1.1' });
  return { fake, req };
}
const body = { studentId: 'recDemoNYFEnFQkia', classId: 'recDemoMrGGgLEIUA' };

describe('MIMA_ADD_STUDENT_PLANNED', () => {
  it('TEST on, LIVE off; explicit wins', () => {
    expect(addStudentPlannedEnabled({ AIRTABLE_PROFILE: 'test' })).toBe(true);
    expect(addStudentPlannedEnabled({ AIRTABLE_PROFILE: 'production' })).toBe(false);
    expect(addStudentPlannedEnabled({ AIRTABLE_PROFILE: 'test', MIMA_ADD_STUDENT_PLANNED: '0' })).toBe(false);
  });
  it('a planned row is unmarked and says it was added ahead; today stays Present', () => {
    const f = walkInToFields({ ...body, date: '2026-11-20' }, TODAY);
    expect(f[WALKIN.present]).toBeUndefined();
    expect(f[WALKIN.note]).toMatch(/^Planned: added ahead on the iPad by a coach on 11\/16\/26 for 11\/20\/26$/);
    expect(walkInToFields({ ...body, date: TODAY }, TODAY)[WALKIN.present]).toBe(true);
    expect(walkInNote(TODAY, TODAY)).toMatch(/^Walk-in added on the iPad/);
  });
  it('flag on: up to 60 days ahead, existing students only; flag off (LIVE): refused', async () => {
    const on = setup();
    const r = await on.req({ ...body, date: '2026-11-20' });
    expect(r.status).toBe(201);
    const created = on.fake.calls.filter((c: { method: string }) => c.method === 'POST').at(-1);
    expect(created.body.fields[WALKIN.present]).toBeUndefined();
    expect((await on.req({ ...body, date: '2027-02-01' })).status).toBe(400); // more than 60 days ahead
    expect((await on.req({ ...body, date: '2026-11-21', newStudent: true })).status).toBe(400); // a brand-new student: not ahead
    const off = setup({ MIMA_ADD_STUDENT_PLANNED: '0' });
    expect((await off.req({ ...body, date: '2026-11-20' })).status).toBe(400);
  });
});

describe('the roster controls (items 1 and 7)', () => {
  it('Add student shows on planned dates when the server allows it; Student Mode on a past date shows neither Add student nor Edit this class', async () => {
    const fs = await import('node:fs');
    const tabs = fs.readFileSync('src/ui/Tabs.tsx', 'utf8');
    expect(tabs).toMatch(/if \(pastLocked && !coachModeOn\.value\) return null;/);
    expect(tabs).toMatch(/const futureOk = selectedMode\.value === 'future' && officeStatus\.value\?\.addStudentPlanned === true;/);
    expect(fs.readFileSync('src/ui/PastEditBanner.tsx', 'utf8')).toMatch(/\{coachModeOn\.value && \(\s*<button[\s\S]*?data-testid="past-edit-start"/);
    expect(fs.readFileSync('src/state/studentPicker.ts', 'utf8')).toMatch(/present: !planned/);
  });
});
