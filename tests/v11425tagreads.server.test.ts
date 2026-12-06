// A row CLEANUP tagged for deletion (tagged_for_deletion,
// fldDemoZHoykdiCNX) must not exist for ANY Current_Attendances read: roster, student history and %, upcoming classes,
// 60-day rates, retention, walk-ins, promotions, notes, single-row reads before writes, the generator and Admin. This has to
// reach LIVE before any tag run. Fake Airtable only (made-up records); nothing here calls Airtable.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs
import { hashPin, loadSecureConfig } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
import { createAdminAirtable } from '../netlify/functions/admin-app';

const TAG = 'fldDemoZHoykdiCNX';
const CA = 'tblDemoBtlcYXsjdg';
const KEEP = 'recDemoYlsosyaVji';
const GONE = 'recDemoLDxcfECoPK';
const env = (profile: string) => ({ AIRTABLE_PAT: 'patFAKEtag002.' + 'b'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile });
const row = (id: string, tagged: boolean) => ({ id, createdTime: '2026-11-20T00:00:00.000Z', fields: {
  fldDemoGnUMhzyagw: '2026-11-19', fldDemoNGvSZjUkeG: [{ id: 'recSTU0000000001', name: 'Kai Sample' }], fldDemovHFTpZsbKZ: ['recCLS0000000001'],
  fldDemoRJZCnyniBR: true, fldDemoFUVCIYeraR: ['Kai Sample'], ...(tagged ? { [TAG]: true } : {}) } });

function world(profile: 'production' | 'test') {
  const urls: string[] = [];
  const fetchImpl = async (url: string) => {
    const u = decodeURIComponent(String(url));
    urls.push(u);
    const single = u.match(/tblDemoBtlcYXsjdg\/(rec[A-Za-z0-9]{14})/);
    if (single) return new Response(JSON.stringify(row(single[1], single[1] === GONE)), { status: 200 });
    if (u.includes(`/${CA}?`)) return new Response(JSON.stringify({ records: [row(KEEP, false), row(GONE, true)] }), { status: 200 });
    return new Response(JSON.stringify({ records: [] }), { status: 200 });
  };
  const cfg = loadSecureConfig(env(profile));
  const limiter = (fn: () => unknown) => Promise.resolve().then(fn);
  return { cfg, urls, fetchImpl, c: createAirtableClient(cfg, { fetchImpl, limiter }) };
}
const ids = (x: { records?: { id: string }[] } | { id: string }[]) => (Array.isArray(x) ? x : x.records || []).map((r) => r.id);

for (const profile of ['production', 'test'] as const) {
  describe(`${profile === 'production' ? 'LIVE' : 'TEST'}: every Current_Attendances read drops tagged rows`, () => {
    const lists: [string, (c: Record<string, (...a: unknown[]) => Promise<unknown>>) => Promise<unknown>][] = [
      ['roster (listByDate)', (c) => c.listByDate('2026-11-19')],
      ['student history and % (studentRows, 61 days)', (c) => c.studentRows('Kai Sample')],
      ['older history (studentRowsAll)', (c) => c.studentRowsAll('Kai Sample')],
      ['upcoming classes (upcomingStudentRows)', (c) => c.upcomingStudentRows('Kai Sample', '2026-11-23', '2026-12-13')],
      ['60-day class rates (rosterWindowRows)', (c) => c.rosterWindowRows(['Kai Sample'])],
      ['retention (retentionWindowRows)', (c) => c.retentionWindowRows("IS_AFTER({attendance_date}, '2026-10-01')")],
      ['walk-ins (walkInRows)', (c) => c.walkInRows()],
      ['walk-in history (walkInHistoryRows)', (c) => c.walkInHistoryRows(['Kai Sample'])],
      ['promotions (promotionRows)', (c) => c.promotionRows('2026-11-19')],
      ['generator (rowsBetween)', (c) => c.rowsBetween('2026-11-23', '2026-12-13', ['fldDemoGnUMhzyagw', 'fldDemoNGvSZjUkeG'])],
    ];
    for (const [name, call] of lists) {
      it(`${name}: asks for the tag field by ID and returns only the untagged row`, async () => {
        const { c, urls, cfg } = world(profile);
        expect(cfg.fields.tagged).toBe(TAG);
        const out = await call(c);
        expect(ids(out as never)).toEqual([KEEP]);
        const caUrls = urls.filter((u) => u.includes(`/${CA}?`));
        expect(caUrls.length).toBeGreaterThan(0);
        for (const u of caUrls) expect(u).toContain(`fields[]=${TAG}`);
      });
    }
    it('single-row reads answer "not found" for a tagged row (and so every write path that reads first refuses it)', async () => {
      const { c } = world(profile);
      await expect(c.getRecord(GONE)).rejects.toMatchObject({ status: 404 });
      await expect(c.promotionRow(GONE)).rejects.toMatchObject({ status: 404 });
      await expect(c.getNotes(GONE)).rejects.toMatchObject({ status: 404 });
      await expect(c.attendanceRow(GONE)).rejects.toMatchObject({ status: 404 });
      expect((await c.getRecord(KEEP)).id).toBe(KEEP);
      expect((await c.attendanceRow(KEEP)).id).toBe(KEEP);
    });
    it('the generator still learns how many tagged rows it skipped', async () => {
      const { c } = world(profile);
      expect((await c.rowsBetween('2026-11-23', '2026-12-13', ['fldDemoGnUMhzyagw'])).tagged).toBe(1);
    });
    it('Admin (student history, missing-enrollment check, attendance report source) drops tagged rows too', async () => {
      const { cfg, fetchImpl } = world(profile);
      const admin = createAdminAirtable(cfg, fetchImpl as never, ((fn: () => unknown) => Promise.resolve().then(fn)) as never);
      const [current] = await admin.adminStudentHistory([KEEP, GONE], [], []);
      expect(ids(current)).toEqual([KEEP]);
      expect(ids(await admin.missingAttendanceEnrollments('2026-11-01', '2026-11-19', ['fldDemoGnUMhzyagw']))).toEqual([KEEP]);
      expect(ids(await admin.rowsBetween('2026-11-01', '2026-11-19', ['fldDemoGnUMhzyagw']))).toEqual([KEEP]);
    });
    it('other tables are not touched (no tag field asked for on Students / Enrollments)', async () => {
      const { c, urls } = world(profile);
      await c.enrollmentRecords(['recENR0000000001']);
      await c.studentRecord('recSTU0000000001', ['fldDemowxTgOzAwhL']);
      for (const u of urls) expect(u).not.toContain(TAG);
    });
  });
}

describe('no Current_Attendances read can skip the filter (source check of server/airtable.mjs)', () => {
  it('every list read on the attendance table goes through listAll or listByDate, and listAll filters by table', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('server/airtable.mjs', 'utf8');
    expect(src).toMatch(/const dropTagged = !!TAG && table === cfg\.table;/);
    expect(src).toMatch(/if \(method === 'GET' && TAG && table === cfg\.table && .*isTaggedRow\(out, TAG\)\)/);
    // Raw list GETs (request('GET', `?…`)) default to the attendance table only in listAll and listByDate.
    const rawDefaultTable = [...src.matchAll(/request\('GET', `\?\$\{qs\}`\)/g)].length;
    expect(rawDefaultTable).toBe(1); // listByDate (filters tagged rows itself, tested above)
  });
});
