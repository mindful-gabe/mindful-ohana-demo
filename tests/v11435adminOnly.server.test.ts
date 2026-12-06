/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import { createAdminHandler, createAdminAirtable, createAdminData } from '../netlify/functions/admin-app';
import { createAttendanceTrendsHandler } from '../netlify/admin/attendanceTrends';
import { createFeatureFlagsViewHandler } from '../netlify/admin/featureFlagsView';
import { createAdminDeclutterHandler } from '../netlify/admin/adminDeclutter';
import { createContactsDirectoryHandler } from '../netlify/admin/contactsDirectory';
import { createTrialsWaitlistHandler } from '../netlify/admin/trialsWaitlist';
import { adminPeopleList, canOpenAdmin } from '../server/adminAccess.mjs';
import { fixtureConfig, secureFixture, NOW } from './jobH.fixture';
// @ts-expect-error plain .mjs server schema module
import { STUDENTS_TABLE, SF } from '../server/mapping.mjs';

// netlify/functions/admin-app.ts:699-700,727-776: every supported core route, with valid query forms.
const corePaths = [
  'access', 'classes', 'square', 'billing', 'attendance-report?from=2026-11-01&to=2026-11-22',
  'guardians?name=Fixture', 'feature-settings', 'students', 'students/rec' + 'x'.repeat(14),
  'enrollments', 'enrollments-by-day', 'store-catalog', 'data-health?issue=negative-spots',
  'student-names', 'rate-card', 'billing-gaps',
];
// netlify/functions/admin-app.ts:798-822: all five separately dispatched families (declutter has only status).
const extensionPaths = ['attendance-trends', 'attendance-trends/status', 'feature-flags', 'feature-flags/status',
  'admin-declutter/status', 'contacts', 'contacts/status', 'trials-waitlist', 'trials-waitlist/status'];
const paths = [...corePaths, ...extensionPaths];

function setup(overrides: NodeJS.ProcessEnv = {}) {
  const s = fixtureConfig({ MIMA_ADMIN_PEOPLE: 'gabe,renee', MIMA_ADMIN_TRENDS: '1',
    MIMA_ADMIN_FLAGS_VIEW: '1', MIMA_ADMIN_DECLUTTER: '1', MIMA_ADMIN_CONTACTS: '1', MIMA_ADMIN_WAITLIST: '1', ...overrides });
  // One synthetic student, otherwise empty local tables. No network or live services.
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => Response.json({ records:
    new URL(String(input)).pathname.split('/').pop() === STUDENTS_TABLE
      ? [{ id: 'rec' + 'x'.repeat(14), fields: { [SF.name]: 'Fixture Student' } }] : [],
  }));
  const client = createAdminAirtable(s.cfg, fetchImpl, (run) => run());
  const options = { env: s.env, store: s.store, fetchImpl, now: () => NOW, client };
  const core = createAdminHandler({ ...options, data: createAdminData(client, s.cfg.fields.absent) });
  const handlers = {
    'attendance-trends': createAttendanceTrendsHandler(options),
    'feature-flags': createFeatureFlagsViewHandler(options),
    'admin-declutter': createAdminDeclutterHandler(options),
    contacts: createContactsDirectoryHandler(options),
    'trials-waitlist': createTrialsWaitlistHandler(options),
  };
  const request = (path: string, person = 'gabe', method = 'GET', extra: Record<string, string> = {}) => {
    const family = path.split('/')[0] as keyof typeof handlers;
    const handle = handlers[family] ?? core;
    return handle(new Request(`https://job-h.example/admin-api/${path}`, {
      method, headers: { Origin: 'https://job-h.example', Authorization: `Bearer ${s.token('device')}`,
        'X-Coach-Token': s.token('coach', person), 'X-Reviewer-Token': s.token('reviewer', person), ...extra },
    }));
  };
  return { ...s, request, fetchImpl };
}

describe('v1.14.35 Admin API authorization across route families', () => {
  // Core: netlify/functions/admin-app.ts:703-725. Extensions delegate to /access:
  // attendanceTrends.ts:182-187; featureFlagsView.ts:126-130; adminDeclutter.ts:32-37;
  // contactsDirectory.ts:176-180; trialsWaitlist.ts:137-141 (all under netlify/admin/).
  it.each(paths)('valid named non-admin session gets 403 on GET %s before upstream reads', async (path) => {
    const s = setup();
    expect((await s.request(path, 'milo')).status).toBe(403);
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });

  // netlify/functions/admin-app.ts:697; netlify/admin/attendanceTrends.ts:174,
  // featureFlagsView.ts:117, adminDeclutter.ts:26, contactsDirectory.ts:168, trialsWaitlist.ts:130.
  it.each(paths)('POST %s is unsupported (405 before auth), including for admins', async (path) => {
    const s = setup();
    for (const person of ['milo', 'gabe']) expect((await s.request(path, person, 'POST')).status).toBe(405);
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });

  // netlify/functions/admin-app.ts:705-706: absent/expired DEVICE session = 401, including extension delegation.
  it.each(paths)('missing/expired device session gets 401 on GET %s', async (path) => {
    const s = setup();
    for (const Authorization of ['', `Bearer ${s.token('device', undefined, true)}`]) {
      expect((await s.request(path, 'gabe', 'GET', { Authorization })).status).toBe(401);
    }
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });

  // netlify/functions/admin-app.ts:707-725: missing/expired coach or personal proof is 403, not 401.
  // /access with missing personal proof returns 200 authorized:false so the UI can offer eligible names.
  it('preserves distinct coach/personal failure statuses rather than claiming every expired session gets 401', async () => {
    const s = setup();
    for (const path of paths) {
      for (const coach of ['', s.token('coach', 'gabe', true)]) {
        expect((await s.request(path, 'gabe', 'GET', { 'X-Coach-Token': coach })).status).toBe(403);
      }
      for (const personal of ['', s.token('reviewer', 'gabe', true)]) {
        const r = await s.request(path, 'gabe', 'GET', { 'X-Reviewer-Token': personal });
        expect(r.status).toBe(path === 'access' ? 200 : 403);
        if (path === 'access') expect(await r.json()).toMatchObject({ authorized: false });
      }
    }
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });

  // netlify/functions/admin-app.ts:714-725,727-776 plus each extension's shared /access check above.
  it.each(['gabe', 'renee'])('%s in MIMA_ADMIN_PEOPLE can read core reports and every extension/status family', async (person) => {
    const s = setup();
    for (const path of paths) {
      expect((await s.request(path, person)).status, path).toBe(200);
    }
    expect(await (await s.request('access', person)).json()).toMatchObject({ authorized: true, coaches: [{ key: person }] });
  });

  // server/adminAccess.mjs:8-20; netlify/functions/admin-app.ts:714-716: configured keys replace defaults.
  it('uses MIMA_ADMIN_PEOPLE as an override even when it grants a Coach title access', async () => {
    const s = setup({ MIMA_ADMIN_PEOPLE: 'milo' });
    for (const path of ['access', 'feature-settings', ...extensionPaths.filter((p) => p.endsWith('/status'))]) {
      expect((await s.request(path, 'milo')).status).toBe(200);
      expect((await s.request(path, 'gabe')).status).toBe(403);
      expect((await s.request(path, 'renee')).status).toBe(403);
    }
  });

  // server/adminAccess.mjs:8-20: unset/blank = Gabe and ANY ren* key, not unrestricted and not title based.
  it('uses the real default with MIMA_ADMIN_PEOPLE unset', async () => {
    expect(adminPeopleList({})).toBeNull();
    for (const key of ['gabe', 'renee', 'renee_v']) expect(canOpenAdmin({ key }, {})).toBe(true);
    expect(canOpenAdmin({ key: 'milo', first: 'Renee' }, {})).toBe(false);
    const s = setup({ MIMA_ADMIN_PEOPLE: undefined });
    for (const key of ['gabe', 'renee', 'milo']) {
      expect((await s.request('access', key)).status).toBe(key === 'milo' ? 403 : 200);
    }
  });

  // server/secure.mjs:950-976: shared Admin PIN only elevates an allowed personal identity.
  // server/secure.mjs:1634-1641: Office status is public to a device; Office data needs role admin.
  it('refuses non-admin shared-PIN elevation and Office data while allowing named admins', async () => {
    const s = secureFixture();
    for (const key of ['milo', 'gabe', 'renee']) {
      const auth = await s.call('/api/auth', { role: 'admin', pin: s.pins.admin }, {
        Authorization: `Bearer ${s.token('device')}`, 'X-Reviewer-Token': s.token('reviewer', key),
      });
      expect(auth.status).toBe(key === 'milo' ? 403 : 200);
      if (key === 'milo') expect(auth.body).toMatchObject({ error: 'admin_limited' });
      else expect(auth.body.role).toBe('admin');
    }
    // v1.14.38 (R1): no device session = refused before any PIN check; with a session but nobody named, the shared Admin PIN is
    // just a wrong PIN (401, counted), so the answer never confirms it
    expect((await s.call('/api/auth', { role: 'admin', pin: s.pins.admin })).status).toBe(401);
    expect((await s.call('/api/auth', { role: 'admin', pin: s.pins.admin }, { Authorization: `Bearer ${s.token('device')}` })).status).toBe(401);
    const headers = { Authorization: `Bearer ${s.token('device')}`, 'X-Coach-Token': s.token('coach', 'milo') };
    expect((await s.call('/api/office/today', undefined, headers, 'GET')).status).toBe(403);
    expect((await s.call('/api/office/undo', {}, headers)).status).toBe(403);
    const status = await s.call('/api/office/status', undefined, headers, 'GET');
    expect(status).toMatchObject({ status: 200, body: { admin: false } });
  });

  // server/secure.mjs:953-974: migration fallback only when there are NO personal PINs configured.
  it('retains shared Admin PIN access on a site with no personal PINs', async () => {
    const s = secureFixture({ MIMA_REVIEWERS: 'none:Coach:None' });
    const auth = await s.call('/api/auth', { role: 'admin', pin: s.pins.admin }, { Authorization: `Bearer ${s.token('device')}` });
    expect(auth).toMatchObject({ status: 200, body: { role: 'admin' } });
  });

});
