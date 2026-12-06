/** @vitest-environment node */
// Nov 27, 2026: Server tests for the three Nov 23 attendance-app leftovers:
//   1. MIMA_PAUSED_CHIP ("Paused until ..." chip enrichment on roster + details)
//   2. MIMA_PARENT_ENROLL_SEARCH (current "Parent Enrollment" search in /api/students)
//   3. MIMA_CONTACT_SHARE_VIEW (read-only "Shared with you" view; requires MIMA_CONTACT_SHARE)
// Synthetic data only: Example names, example.invalid emails, 202-555-01xx numbers.
import { describe, expect, it, vi } from 'vitest';
import { contactShareViewEnabled, parentEnrollSearchEnabled, pausedChipEnabled } from '../server/attendanceLeftovers.mjs';
import { PAUSE_END_DATE_FIELD, enrichRosterPaused, pauseInfoForEnrollment } from '../server/pausedChip.mjs';
import { currentParentEnrollmentStudentIds, isCurrentParentEnrollment } from '../server/parentEnrollSearch.mjs';
import { CONTACT_SHARE_VIEW_PATH, approvedSharesForRecipient } from '../server/contactShareView.mjs';
import { CONTACT_SHARE_KEY, CONTACT_SHARE_TTL_MS } from '../server/contactShare.mjs';
import { createMemoryCasBlobs } from '../server/contactShareLive.mjs';
// @ts-expect-error plain .mjs server module
import { createSecureHandler, hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script module
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';
import { codeMimaNames } from '../netlify/admin/featureFlagsView';

const TODAY = '2026-11-27';
const NOW = Date.parse('2026-11-27T22:00:00Z'); // 12:00 PM HST
const SECRET = 's'.repeat(48);
const PIN = hashPin('4719');
const TEST_BASE = 'appDemoQQnVtsJJwI';
const LIVE_BASE = 'appDemohSDeqkOvhL';

const STU_OFFER = 'recDemospKZmImFJh';
const STU_RECIPIENT = 'recDemodVfILnWXSh';
const STU_OTHER = 'recDemozAjgJjyuXP';
const STU_PARENT_NOW = 'recDemoQKPkVHkmRx';
const STU_PARENT_PAST = 'recDemowuSOgCqOXB';
const STU_PARENT_FUT = 'recDemogilGcblWtI';
const GUA_MOM = 'recDemophHkYvdVQf';
const GUA_DAD = 'recDemodPIIVpMBQc';
const GUA_OPTOUT = 'recDemoPPhPozYWeC';
const CLS_MON = 'recDemoAZKKtfkgbF';
const ENR_PAUSED = 'recDemoKqPEBIwYIY';

function makeEnv(profile: 'test' | 'production', extra: Record<string, string> = {}) {
  return {
    AIRTABLE_PAT: 'patFAKEleftovers.' + 'a'.repeat(64),
    SESSION_SECRET: SECRET,
    MIMA_STUDIO_PIN_HASH: PIN,
    MIMA_COACH_PIN_HASH: PIN,
    MIMA_LOCAL_HARNESS: '1',
    AIRTABLE_PROFILE: profile,
    AIRTABLE_BASE_ID: profile === 'test' ? TEST_BASE : LIVE_BASE,
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe',
    MIMA_REVIEWER_GABE_PIN_HASH: PIN,
    ...extra,
  };
}

describe('Nov 23 leftovers — feature flags', () => {
  it('all three flags default ON in TEST and OFF in LIVE, honor explicit overrides and MIMA_FLAG_DEFAULTS=0', () => {
    for (const [fn, name] of [
      [pausedChipEnabled, 'MIMA_PAUSED_CHIP'],
      [parentEnrollSearchEnabled, 'MIMA_PARENT_ENROLL_SEARCH'],
      [contactShareViewEnabled, 'MIMA_CONTACT_SHARE_VIEW'],
    ] as const) {
      expect(fn({}, 'test')).toBe(true);
      expect(fn({}, 'production')).toBe(false);
      expect(fn({ [name]: '0' }, 'test')).toBe(false);
      expect(fn({ [name]: 'off' }, 'test')).toBe(false);
      expect(fn({ [name]: '1' }, 'production')).toBe(true);
      expect(fn({ [name]: 'true' }, 'production')).toBe(true);
      expect(fn({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
      expect(codeMimaNames).toContain(name);
    }
  });

  it('/api/office/status reports all three flags and requires MIMA_CONTACT_SHARE for contactShareView', async () => {
    const readStatus = async (profile: 'test' | 'production', extra: Record<string, string> = {}) => {
      const cfg = loadSecureConfig(makeEnv(profile, extra));
      const h = createSecureHandler(cfg, {
        store: memoryStore(),
        contactShareStore: createMemoryCasBlobs(),
        now: () => NOW,
        fetchImpl: (async () => new Response('{}', { status: 404 })) as never,
      });
      const dev = signSession({ role: 'device', gymId: cfg.gymId, now: NOW, unlock: 'pin' }, SECRET).token;
      const res = await h(new Request('http://x.test/api/office/status', { headers: { Origin: 'http://x.test', Authorization: `Bearer ${dev}` } }));
      expect(res.status).toBe(200);
      return (await res.json()) as { pausedChip?: boolean; parentEnrollSearch?: boolean; contactShare?: boolean; contactShareView?: boolean };
    };
    expect(await readStatus('test')).toMatchObject({ pausedChip: true, parentEnrollSearch: true, contactShare: true, contactShareView: true });
    expect(await readStatus('production')).toMatchObject({ pausedChip: false, parentEnrollSearch: false, contactShare: false, contactShareView: false });
    expect(await readStatus('test', { MIMA_CONTACT_SHARE: '0', MIMA_CONTACT_SHARE_VIEW: '1' })).toMatchObject({ contactShare: false, contactShareView: false });
    expect(await readStatus('test', { MIMA_CONTACT_SHARE: '1', MIMA_CONTACT_SHARE_VIEW: '0' })).toMatchObject({ contactShare: true, contactShareView: false });
    expect(await readStatus('production', { MIMA_CONTACT_SHARE: '1', MIMA_CONTACT_SHARE_VIEW: '1' })).toMatchObject({ contactShare: true, contactShareView: true });
  });
});

describe('Item 1 — MIMA_PAUSED_CHIP server logic & routes', () => {
  it('pauseInfoForEnrollment handles active pause with end date, without end date, past end date, and future pause', () => {
    expect(pauseInfoForEnrollment(TODAY, { status: 'Enrolled! - Paused', pauseStart: '2026-11-20', pauseEnd: '2026-12-08' })).toEqual({ paused: true, pausedUntil: '2026-12-08' });
    expect(pauseInfoForEnrollment(TODAY, { status: 'Enrolled! - Paused', pauseEnd: null })).toEqual({ paused: true, pausedUntil: null });
    expect(pauseInfoForEnrollment(TODAY, { status: 'Enrolled! - Paused', pauseEnd: '2026-11-20' })).toEqual({ paused: true, pausedUntil: null });
    expect(pauseInfoForEnrollment(TODAY, { status: 'Enrolled!', pauseStart: '2026-12-01', pauseEnd: '2026-12-15' })).toEqual({ paused: false, pausedUntil: null });
    expect(pauseInfoForEnrollment(TODAY, { status: 'Enrolled!', pauseStart: '2026-11-20', pauseEnd: '2026-12-08' })).toEqual({ paused: true, pausedUntil: '2026-12-08' });
    expect(pauseInfoForEnrollment(TODAY, { attendanceDetail: 'Enrolled! - Paused' })).toEqual({ paused: true, pausedUntil: null });
    expect(pauseInfoForEnrollment(TODAY, { status: 'Enrolled!', attendanceDetail: 'Regular' })).toEqual({ paused: false, pausedUntil: null });
  });

  it('enrichRosterPaused skips everything when disabled and sets paused/pausedUntil when enabled', () => {
    const records = [
      { id: 'recROW1', fields: { [PAUSE_END_DATE_FIELD]: '2026-12-08' } },
      { id: 'recROW2', fields: {} },
    ];
    const off = { rows: [{ id: 'recROW1', attendanceDetail: 'Regular' }, { id: 'recROW2', attendanceDetail: 'Enrolled! - Paused' }] };
    enrichRosterPaused(off, records, { today: TODAY, enabled: false });
    expect(off.rows[0]).not.toHaveProperty('paused');
    expect(off.rows[1]).not.toHaveProperty('paused');

    const on = { rows: [{ id: 'recROW1', attendanceDetail: 'Regular' }, { id: 'recROW2', attendanceDetail: 'Enrolled! - Paused' }] };
    enrichRosterPaused(on, records, { today: TODAY, enabled: true });
    expect(on.rows[0]).toMatchObject({ paused: true, pausedUntil: '2026-12-08' });
    expect(on.rows[1]).toMatchObject({ paused: true, pausedUntil: null });
  });

  it('GET /api/roster and /api/attendance/:id/student attach pause info only when MIMA_PAUSED_CHIP is on', async () => {
    const run = async (extra: Record<string, string>) => {
      const cfg = loadSecureConfig(makeEnv('test', extra));
      const fake = createFakeAirtable(cfg, {
        records: [
          {
            id: 'recDemofuhHtNTaQx',
            fields: {
              fldDemoGnUMhzyagw: TODAY,
              fldDemoNGvSZjUkeG: [STU_OFFER],
              fldDemoFUVCIYeraR: ['Example Paused'],
              fldDemovHFTpZsbKZ: [CLS_MON],
              fldDemotvAQmBPRvs: ['#01_Mon_3pm'],
              fldDemorSfWeITcDx: 'Regular',
              fldDemokhjzjzRaPH: [ENR_PAUSED],
              [PAUSE_END_DATE_FIELD]: '2026-12-08',
            },
          },
        ],
        tables: {
          tblDemoYbCKcAQWGf: [{ id: STU_OFFER, fields: { fldDemoanOklPBrtX: 'Example Paused', fldDemoofxtKcmxeY: [ENR_PAUSED] } }],
          tblDemoSCRuFZWgTH: [{ id: CLS_MON, fields: { fldDemoTlTjehkjWX: 'ID_01 - Mon 3:10pm - Mini Ninjas' } }],
          tblDemouxUHCNlnbX: [{ id: ENR_PAUSED, fields: { fldDemoeFWHxbNLBq: [CLS_MON], fldDemoqJSITiVjfF: 'Enrolled! - Paused (spot held)', fldDemotrdkuiZBlE: '2026-11-20', fldDemoZTTxioMuvD: '2026-12-08' } }],
        },
      });
      const client = createAirtableClient(cfg, { fetchImpl: fake.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
      const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
      const dev = signSession({ role: 'device', gymId: cfg.gymId, now: NOW, unlock: 'pin' }, SECRET).token;
      const roster = await (await h(new Request(`http://x.test/api/roster?date=${TODAY}`, { headers: { Origin: 'http://x.test', Authorization: `Bearer ${dev}` } }))).json();
      const detail = await (await h(new Request('http://x.test/api/attendance/recDemofuhHtNTaQx/student', { headers: { Origin: 'http://x.test', Authorization: `Bearer ${dev}` } }))).json();
      expect(fake.calls.every((c: { method: string }) => c.method === 'GET')).toBe(true);
      return { rosterRow: roster.rows[0], detailRow: detail.row };
    };
    const on = await run({});
    expect(on.rosterRow).toMatchObject({ paused: true, pausedUntil: '2026-12-08' });
    expect(on.detailRow).toMatchObject({ paused: true, pausedUntil: '2026-12-08' });
    const off = await run({ MIMA_PAUSED_CHIP: '0' });
    expect(off.rosterRow.paused).toBeUndefined();
    expect(off.detailRow.paused).toBeUndefined();
  });
});

describe('Item 2 — MIMA_PARENT_ENROLL_SEARCH server logic & /api/students', () => {
  it('isCurrentParentEnrollment enforces status and inclusive first/last dates', () => {
    const f = (status: string, firstDay?: string, lastDay?: string) => ({
      fldDemoqJSITiVjfF: status,
      ...(firstDay ? { fldDemomgEDiquecf: firstDay } : {}),
      ...(lastDay ? { fldDemoJDzLfbHsfn: lastDay } : {}),
    });
    expect(isCurrentParentEnrollment(f('Parent Enrollment', '2026-11-27', '2026-12-31'), TODAY)).toBe(true); // firstDay === today
    expect(isCurrentParentEnrollment(f('Parent Enrollment', '2026-09-01', '2026-11-27'), TODAY)).toBe(true); // lastDay === today
    expect(isCurrentParentEnrollment(f('Parent Enrollment'), TODAY)).toBe(true); // open-ended
    expect(isCurrentParentEnrollment(f('Parent Enrollment', '2026-11-28'), TODAY)).toBe(false); // future
    expect(isCurrentParentEnrollment(f('Parent Enrollment', '2026-09-01', '2026-11-26'), TODAY)).toBe(false); // ended yesterday
    expect(isCurrentParentEnrollment(f('Enrolled!', '2026-09-01'), TODAY)).toBe(false);
    expect(isCurrentParentEnrollment(f('Previously Enrolled', '2026-09-01'), TODAY)).toBe(false);

    const ids = currentParentEnrollmentStudentIds(
      [
        { fields: { fldDemoTYEQJkdOCx: [STU_PARENT_NOW], ...f('Parent Enrollment', '2026-10-01') } },
        { fields: { fldDemoTYEQJkdOCx: [STU_PARENT_PAST], ...f('Parent Enrollment', '2026-01-01', '2026-11-26') } },
        { fields: { fldDemoTYEQJkdOCx: [STU_PARENT_FUT], ...f('Parent Enrollment', '2026-12-01') } },
      ],
      TODAY,
    );
    expect([...ids]).toEqual([STU_PARENT_NOW]);
  });

  it('GET /api/students finds current Parent Enrollment only when current and flag is on, tags parentEnrollment, read only', async () => {
    const run = async (profile: 'test' | 'production', extra: Record<string, string> = {}) => {
      const cfg = loadSecureConfig(makeEnv(profile, extra));
      const fake = createFakeAirtable(cfg, {
        tables: {
          tblDemoYbCKcAQWGf: [
            { id: STU_PARENT_NOW, fields: { fldDemoanOklPBrtX: 'Example Mary Current', fldDemoGBkxrkzESK: 'Example', fldDemoDfDwqWDFou: 'Mary Current', fldDemohdbCjvlnYN: 'no', fldDemoOpchgloHXk: ['guardian'] } },
            { id: STU_PARENT_PAST, fields: { fldDemoanOklPBrtX: 'Example Mary Ended', fldDemoGBkxrkzESK: 'Example', fldDemoDfDwqWDFou: 'Mary Ended', fldDemohdbCjvlnYN: 'no', fldDemoOpchgloHXk: ['guardian'] } },
            { id: STU_PARENT_FUT, fields: { fldDemoanOklPBrtX: 'Example Mary Future', fldDemoGBkxrkzESK: 'Example', fldDemoDfDwqWDFou: 'Mary Future', fldDemohdbCjvlnYN: 'no', fldDemoOpchgloHXk: ['guardian'] } },
          ],
          tblDemouxUHCNlnbX: [
            { id: 'recDemofcwMcuDOcy', fields: { fldDemoTYEQJkdOCx: [STU_PARENT_NOW], fldDemoqJSITiVjfF: 'Parent Enrollment', fldDemomgEDiquecf: '2026-08-01' } },
            { id: 'recDemoGyWEFmeqfc', fields: { fldDemoTYEQJkdOCx: [STU_PARENT_PAST], fldDemoqJSITiVjfF: 'Parent Enrollment', fldDemomgEDiquecf: '2026-01-01', fldDemoJDzLfbHsfn: '2026-11-26' } },
            { id: 'recDemobndLNLvLkg', fields: { fldDemoTYEQJkdOCx: [STU_PARENT_FUT], fldDemoqJSITiVjfF: 'Parent Enrollment', fldDemomgEDiquecf: '2026-12-01' } },
          ],
        },
      });
      const client = createAirtableClient(cfg, { fetchImpl: fake.fetch, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
      const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => NOW });
      const dev = signSession({ role: 'device', gymId: cfg.gymId, now: NOW, unlock: 'pin' }, SECRET).token;
      const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, SECRET).token;
      const res = await h(new Request('http://x.test/api/students?q=mary', { headers: { Origin: 'http://x.test', Authorization: `Bearer ${dev}`, 'X-Coach-Token': coach } }));
      expect(res.status).toBe(200);
      expect(fake.calls.every((c: { method: string }) => c.method === 'GET')).toBe(true);
      return (await res.json()).students as Array<{ id: string; active: boolean; parentEnrollment?: boolean }>;
    };

    const on = await run('test');
    expect(on).toHaveLength(1);
    expect(on[0]).toMatchObject({ id: STU_PARENT_NOW, active: true, parentEnrollment: true });

    const offTest = await run('test', { MIMA_PARENT_ENROLL_SEARCH: '0' });
    expect(offTest).toHaveLength(0);

    const offLive = await run('production');
    expect(offLive).toHaveLength(0);
  });
});

describe('Item 3 — MIMA_CONTACT_SHARE_VIEW read-only server & PIN boundary', () => {
  const iso = (ms: number) => new Date(ms).toISOString();

  it('approvedSharesForRecipient keeps ONLY fully approved, non-expired, non-withdrawn shares for the right recipient', () => {
    const events = [
      // Fully approved (1 guardian) for STU_RECIPIENT
      { type: 'requested', requestId: 'req_ok_1', requesterStudentId: STU_OFFER, friendStudentIds: [STU_RECIPIENT], selectedGuardianIds: [GUA_MOM], at: iso(NOW - 3600_000), expiresAt: iso(NOW + CONTACT_SHARE_TTL_MS - 3600_000) },
      { type: 'approved', requestId: 'req_ok_1', guardianId: GUA_MOM, at: iso(NOW - 1800_000) },
      // Fully approved (2 guardians) for STU_RECIPIENT
      { type: 'requested', requestId: 'req_ok_2', requesterStudentId: STU_OFFER, friendStudentIds: [STU_RECIPIENT], selectedGuardianIds: [GUA_MOM, GUA_DAD], at: iso(NOW - 2000_000), expiresAt: iso(NOW + CONTACT_SHARE_TTL_MS) },
      { type: 'approved', requestId: 'req_ok_2', guardianId: GUA_MOM, at: iso(NOW - 1500_000) },
      { type: 'approved', requestId: 'req_ok_2', guardianId: GUA_DAD, at: iso(NOW - 1000_000) },
      // Pending (only 1 of 2 approved) -> excluded
      { type: 'requested', requestId: 'req_partial', requesterStudentId: STU_OFFER, friendStudentIds: [STU_RECIPIENT], selectedGuardianIds: [GUA_MOM, GUA_DAD], at: iso(NOW - 1000_000), expiresAt: iso(NOW + CONTACT_SHARE_TTL_MS) },
      { type: 'approved', requestId: 'req_partial', guardianId: GUA_MOM, at: iso(NOW - 500_000) },
      // Declined -> excluded
      { type: 'requested', requestId: 'req_declined', requesterStudentId: STU_OFFER, friendStudentIds: [STU_RECIPIENT], selectedGuardianIds: [GUA_MOM], at: iso(NOW - 1000_000), expiresAt: iso(NOW + CONTACT_SHARE_TTL_MS) },
      { type: 'declined', requestId: 'req_declined', guardianId: GUA_MOM, at: iso(NOW - 500_000) },
      // Expired by clock (72h passed) -> excluded
      { type: 'requested', requestId: 'req_expired_time', requesterStudentId: STU_OFFER, friendStudentIds: [STU_RECIPIENT], selectedGuardianIds: [GUA_MOM], at: iso(NOW - CONTACT_SHARE_TTL_MS - 1000), expiresAt: iso(NOW - 1000) },
      { type: 'approved', requestId: 'req_expired_time', guardianId: GUA_MOM, at: iso(NOW - CONTACT_SHARE_TTL_MS) },
      // Expired event -> excluded
      { type: 'requested', requestId: 'req_expired_ev', requesterStudentId: STU_OFFER, friendStudentIds: [STU_RECIPIENT], selectedGuardianIds: [GUA_MOM], at: iso(NOW - 1000_000), expiresAt: iso(NOW + CONTACT_SHARE_TTL_MS) },
      { type: 'approved', requestId: 'req_expired_ev', guardianId: GUA_MOM, at: iso(NOW - 900_000) },
      { type: 'expired', requestId: 'req_expired_ev', at: iso(NOW - 800_000) },
      // Withdrawn event -> excluded
      { type: 'requested', requestId: 'req_withdrawn', requesterStudentId: STU_OFFER, friendStudentIds: [STU_RECIPIENT], selectedGuardianIds: [GUA_MOM], at: iso(NOW - 1000_000), expiresAt: iso(NOW + CONTACT_SHARE_TTL_MS) },
      { type: 'approved', requestId: 'req_withdrawn', guardianId: GUA_MOM, at: iso(NOW - 900_000) },
      { type: 'withdrawn', requestId: 'req_withdrawn', at: iso(NOW - 800_000) },
      // Approved for ANOTHER student -> excluded for STU_RECIPIENT
      { type: 'requested', requestId: 'req_other', requesterStudentId: STU_OFFER, friendStudentIds: [STU_OTHER], selectedGuardianIds: [GUA_MOM], at: iso(NOW - 1000_000), expiresAt: iso(NOW + CONTACT_SHARE_TTL_MS) },
      { type: 'approved', requestId: 'req_other', guardianId: GUA_MOM, at: iso(NOW - 500_000) },
    ];
    const got = approvedSharesForRecipient(events, STU_RECIPIENT, NOW);
    expect(got.map((g) => g.requestId)).toEqual(['req_ok_2', 'req_ok_1']);
    expect(approvedSharesForRecipient(events, STU_OTHER, NOW).map((g) => g.requestId)).toEqual(['req_other']);
  });

  it('enforces flags, read-only store access, names-only before PIN unlock, and 403/200 on details=1', async () => {
    const raw = createMemoryCasBlobs();
    await raw.setJSON(CONTACT_SHARE_KEY, [
      { type: 'requested', requestId: 'req_live_ok', requesterStudentId: STU_OFFER, friendStudentIds: [STU_RECIPIENT], selectedGuardianIds: [GUA_MOM], at: iso(NOW - 3600_000), expiresAt: iso(NOW + CONTACT_SHARE_TTL_MS - 3600_000) },
      { type: 'approved', requestId: 'req_live_ok', guardianId: GUA_MOM, at: iso(NOW - 1800_000) },
      // Pending request should never show
      { type: 'requested', requestId: 'req_live_pending', requesterStudentId: STU_OFFER, friendStudentIds: [STU_RECIPIENT], selectedGuardianIds: [GUA_DAD], at: iso(NOW - 1000_000), expiresAt: iso(NOW + CONTACT_SHARE_TTL_MS) },
    ]);
    const setSpy = vi.spyOn(raw, 'setJSON');
    const delSpy = vi.spyOn(raw, 'delete');

    const setupHandler = (profile: 'test' | 'production', extra: Record<string, string> = {}) => {
      const cfg = loadSecureConfig(makeEnv(profile, extra));
      const fetchImpl = vi.fn(async (url: string, init: { method?: string } = {}) => {
        expect(init.method || 'GET').toBe('GET');
        const u = new URL(String(url));
        const f = u.searchParams.get('filterByFormula') || '';
        if (u.pathname.includes('tblDemoYbCKcAQWGf') && f.includes('enrolled?')) {
          return new Response(
            JSON.stringify({
              records: [
                { id: STU_OFFER, fields: { fldDemoGBkxrkzESK: 'Example Kai', fldDemoanOklPBrtX: 'Example Kai', fldDemohdbCjvlnYN: 'yes' } },
                { id: STU_RECIPIENT, fields: { fldDemoGBkxrkzESK: 'Example Lani', fldDemoanOklPBrtX: 'Example Lani', fldDemohdbCjvlnYN: 'yes' } },
                { id: STU_OTHER, fields: { fldDemoGBkxrkzESK: 'Example Noah', fldDemoanOklPBrtX: 'Example Noah', fldDemohdbCjvlnYN: 'yes' } },
              ],
            }),
            { status: 200 },
          );
        }
        if (u.pathname.includes('tblDemoYbCKcAQWGf')) {
          return new Response(
            JSON.stringify({ records: [{ id: STU_OFFER, fields: { fldDemonUmkYYivIQ: [GUA_MOM], fldDemobmGqXotVHR: [GUA_DAD], fldDemorEzneJNNav: [GUA_OPTOUT] } }] }),
            { status: 200 },
          );
        }
        if (u.pathname.includes('tblDemoYzEzPfdHry')) {
          return new Response(
            JSON.stringify({
              records: [
                { id: GUA_MOM, fields: { fldDemoGuUXsqqGPT: 'Example Pat', fldDemobGQEKwlEMh: 'Offer', fldDemoLGGfDkUdCu: '(202) 555-0142', fldDemoDjmwMfypAq: 'pat.offer@example.invalid' } },
                { id: GUA_DAD, fields: { fldDemoGuUXsqqGPT: 'Example Sam', fldDemobGQEKwlEMh: 'Offer', fldDemoLGGfDkUdCu: '(202) 555-0143', fldDemoDjmwMfypAq: 'sam.offer@example.invalid' } },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ records: [] }), { status: 200 });
      });
      const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
      const h = createSecureHandler(cfg, { client, store: memoryStore(), contactShareStore: raw, now: () => NOW, fetchImpl: fetchImpl as never });
      const dev = signSession({ role: 'device', gymId: cfg.gymId, now: NOW, unlock: 'pin' }, SECRET).token;
      const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: NOW }, SECRET).token;
      const call = async (qs: string, withCoach = false) => {
        const res = await h(
          new Request(`http://x.test${CONTACT_SHARE_VIEW_PATH}?${qs}`, {
            headers: { Origin: 'http://x.test', Authorization: `Bearer ${dev}`, ...(withCoach ? { 'X-Coach-Token': coach } : {}) },
          }),
        );
        return { status: res.status, body: await res.json() };
      };
      return { call };
    };

    // Flags off -> 404
    expect((await setupHandler('production').call(`studentId=${STU_RECIPIENT}`)).status).toBe(404);
    expect((await setupHandler('test', { MIMA_CONTACT_SHARE_VIEW: '0' }).call(`studentId=${STU_RECIPIENT}`)).status).toBe(404);
    expect((await setupHandler('test', { MIMA_CONTACT_SHARE: '0' }).call(`studentId=${STU_RECIPIENT}`)).status).toBe(404);

    // Flags on (TEST default)
    const { call } = setupHandler('test');

    // Unrelated recipient sees empty list
    const other = await call(`studentId=${STU_OTHER}`);
    expect(other.status).toBe(200);
    expect(other.body.shares).toEqual([]);

    // Student mode (no details=1): names only, ZERO phone or email in response!
    const namesOnly = await call(`studentId=${STU_RECIPIENT}`);
    expect(namesOnly.status).toBe(200);
    expect(namesOnly.body.detailsUnlocked).toBe(false);
    expect(namesOnly.body.shares).toHaveLength(1);
    expect(namesOnly.body.shares[0]).toMatchObject({
      requestId: 'req_live_ok',
      offeringStudentFirst: 'Example',
      offeringGuardianNames: ['Example Pat Offer'],
    });
    expect(namesOnly.body.shares[0].contacts).toBeUndefined();
    expect(JSON.stringify(namesOnly.body)).not.toMatch(/555-0142|555-0143|example\.invalid/);

    // details=1 without coach token -> 403, ZERO phone/email
    const denied = await call(`studentId=${STU_RECIPIENT}&details=1`, false);
    expect(denied.status).toBe(403);
    expect(JSON.stringify(denied.body)).not.toMatch(/555|example\.invalid/);

    // details=1 WITH coach token -> approved fields only (never Dad's unapproved info)
    const unlocked = await call(`studentId=${STU_RECIPIENT}&details=1`, true);
    expect(unlocked.status).toBe(200);
    expect(unlocked.body.detailsUnlocked).toBe(true);
    expect(unlocked.body.shares).toHaveLength(1);
    expect(unlocked.body.shares[0].contacts).toEqual([
      { name: 'Example Pat Offer', phone: '+12025550142', email: 'pat.offer@example.invalid' },
    ]);
    expect(JSON.stringify(unlocked.body)).not.toContain('5550143');
    expect(JSON.stringify(unlocked.body)).not.toContain('sam.offer');

    // Strictly READ ONLY: zero writes/deletes to Blobs store
    expect(setSpy).not.toHaveBeenCalled();
    expect(delSpy).not.toHaveBeenCalled();
  });
});
