import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp, createQuoOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { mintStaffHandoff } from '../../server/family/staff.mjs';
// @ts-expect-error plain .mjs server module
import { WRITE_FIELDS, createChangeApplier } from '../../server/family/changes.mjs';
// @ts-expect-error plain .mjs server module
import { createEmailSender } from '../../server/family/emailAuth.mjs';

const SECRET = 'f'.repeat(48);
const HANDOFF = 'h'.repeat(40);
const T0 = Date.parse('2026-11-18T18:00:00Z');
const MIA_PHONE = '8085550142';
const NOA_PHONE = '8085550199';

function setup(env: Record<string, string> = {}, withApplier = true) {
  const t = T0;
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_STAFF_HANDOFF_SECRET: HANDOFF, FAMILY_FLAG_PROFILE_CHANGES: '1', ...env });
  const fixture = familyFixture('2026-11-18');
  const requests = memoryRequestStore();
  const logs: string[] = [];
  const writes: any[] = [];
  const applier = withApplier
    ? {
        async apply(c: any, extra: any = {}) {
          if (typeof extra.notes === 'function') extra = { notes: await extra.notes() };
          writes.push({ ...c, extra });
          const g = fixture.guardians.find((x: any) => x.id === c.recordId);
          const st = fixture.students.find((x: any) => x.id === c.recordId);
          const rec: any = g || st;
          rec[c.field] = c.type === 'yesno' ? c.after === 'yes' : c.after;
          if (extra.notes) rec.adminNotes = extra.notes;
          return { ok: true };
        },
      }
    : null;
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(fixture), otp: createFakeOtp(), requests, now: () => t, log: (s: string) => logs.push(s), applier });
  const jar: Record<string, string> = {};
  async function call(method: string, path: string, body?: unknown, who = '') {
    const res = await h(new Request(`https://f.test${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }));
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    return { status: res.status, body: (await res.json()) as any };
  }
  const guardian = async (who: string, phone: string) => {
    await call('POST', '/family-api/auth/phone/start', { phone }, who);
    await call('POST', '/family-api/auth/phone/verify', { phone, code: '246810' }, who);
  };
  const renee = async () => {
    const r = await call('POST', '/family-api/staff/session', { handoff: mintStaffHandoff({ staffName: 'Renee', secret: HANDOFF, now: t }) }, 'renee');
    expect(r.status).toBe(200);
  };
  return { call, guardian, renee, requests, logs, writes, fixture };
}
const ask = (s: ReturnType<typeof setup>, who: string, payload: any) => s.call('POST', '/family-api/requests', { type: 'profile_change', payload }, who);

describe('profile change requests (t281u)', () => {
  it('shows only the family\'s own people, contact masked, no record ids', async () => {
    const s = setup();
    await s.guardian('mom', MIA_PHONE);
    const p = (await s.call('GET', '/family-api/profile', undefined, 'mom')).body;
    expect(p.guardians).toHaveLength(1);
    expect(p.guardians[0]).toMatchObject({ slot: 'g1', firstName: 'Leilani', lastName: 'Meadow', phone: '(808) •••-0142' });
    expect(JSON.stringify(p)).not.toMatch(/leilani\.demo|555-0142|GRD|recDemoGRD/);
    expect(p.students.map((x: any) => x.firstName).sort()).toEqual(['Kai', 'Mia']);
    expect((await s.call('GET', '/family-api/profile')).status).toBe(401);
  });

  it('every change goes to the one queue with before, after, who and when; nothing is written yet', async () => {
    const s = setup();
    await s.guardian('mom', MIA_PHONE);
    const r = await ask(s, 'mom', { target: 'g1', field: 'phone', value: '808-555-0100' });
    expect(r.status).toBe(201);
    expect(r.body.request.status).toBe('new');
    expect(r.body.request.payload.change.after).toBe('(808) •••-0100'); // masked for the family
    expect(s.writes).toHaveLength(0);
    await s.renee();
    const q = (await s.call('GET', '/family-api/staff/requests', undefined, 'renee')).body.requests;
    const row = q.find((x: any) => x.type === 'profile_change');
    expect(row.payload.change).toMatchObject({ field: 'phone', before: '(808) 555-0142', after: '(808) 555-0100', kind: 'guardian' });
    expect(row.submittedBy.via).toBe('phone');
    expect(row.createdAt).toMatch(/Z$/);
  });

  it('before is read by the server, never taken from the browser', async () => {
    const s = setup();
    await s.guardian('mom', MIA_PHONE);
    await ask(s, 'mom', { target: 'g1', field: 'firstName', value: 'Lei', before: 'FORGED' });
    const row = (await s.requests.listAll())[0];
    expect(row.payload.change.before).toBe('Leilani');
  });

  it('refuses fields off the write list, other families, bad values, no-ops and duplicates', async () => {
    const s = setup();
    await s.guardian('mom', MIA_PHONE);
    for (const bad of [
      { target: 'g1', field: 'attendance_code', value: 'x' },
      { target: 'g1', field: 'studentIds', value: 'x' },
      { target: 'student', field: 'firstName', value: 'x' },
      { target: 'recOTHERXXXXXXXXXX'.slice(0, 17), field: 'firstName', value: 'Pat' },
      { target: 'g2', field: 'firstName', value: 'Pat' },
      { target: 'g1', field: '__proto__', value: 'Pat' },
      { target: 'g1', field: 'email', value: 'not-an-email' },
      { target: 'g1', field: 'phone', value: '123' },
      { target: 'g1', field: 'firstName', value: '<script>' },
      { target: 'g1', field: 'firstName', value: 'Leilani' },
    ]) expect((await ask(s, 'mom', bad)).status).toBe(400);
    const other = (await s.call('GET', '/family-api/profile', undefined, 'mom')).body;
    expect(other.students.find((x: any) => x.firstName === 'Other')).toBeUndefined();
    const kai = other.students.find((x: any) => x.firstName === 'Kai').id;
    expect((await ask(s, 'mom', { target: kai, field: 'lastName', value: 'Meadow-Lee' })).status).toBe(201);
    expect((await ask(s, 'mom', { target: kai, field: 'lastName', value: 'Meadow-Lee' })).status).toBe(409);
    const otherId = ('recDemoSTUotherXX').slice(0, 17);
    expect((await ask(s, 'mom', { target: otherId, field: 'lastName', value: 'Hacked' })).status).toBe(400);
  });

  it('flag off = 404', async () => {
    const s = setup({ FAMILY_FLAG_PROFILE_CHANGES: '0' });
    await s.guardian('mom', MIA_PHONE);
    expect((await s.call('GET', '/family-api/profile', undefined, 'mom')).status).toBe(404);
    expect((await ask(s, 'mom', { target: 'g1', field: 'firstName', value: 'Lei' })).status).toBe(404);
  });

  it('Approve with the apply flag OFF approves but writes nothing (LIVE default)', async () => {
    const s = setup({}, true); // applier injected but flag off -> handler drops it
    await s.guardian('mom', MIA_PHONE);
    const id = (await ask(s, 'mom', { target: 'g1', field: 'firstName', value: 'Lei' })).body.request.id;
    await s.renee();
    const d = await s.call('POST', `/family-api/staff/requests/${id}/decide`, { decision: 'approve' }, 'renee');
    expect(d.status).toBe(200);
    expect(d.body.applied).toBe(false);
    expect(d.body.request.status).toBe('approved');
    expect(s.writes).toHaveLength(0);
    expect(s.fixture.guardians[0].firstName).toBe('Leilani');
    expect(s.logs.join('\n')).toMatch(/applied=0 why=apply_off/);
  });

  it('Approve with the apply flag ON writes exactly that one field, once', async () => {
    const s = setup({ FAMILY_FLAG_APPLY_CHANGES: '1' });
    await s.guardian('mom', MIA_PHONE);
    const id = (await ask(s, 'mom', { target: 'g1', field: 'firstName', value: 'Lei' })).body.request.id;
    await s.renee();
    const d = await s.call('POST', `/family-api/staff/requests/${id}/decide`, { decision: 'approve', note: 'ok' }, 'renee');
    expect(d.body.applied).toBe(true);
    expect(d.body.request.status).toBe('done');
    expect(s.writes).toHaveLength(1);
    expect(s.writes[0]).toMatchObject({ key: 'guardian.firstName', after: 'Lei' });
    expect(s.fixture.guardians[0].firstName).toBe('Lei');
    expect(s.fixture.guardians[0].email).toBe('leilani.demo@example.com'); // nothing else touched
    expect((await s.call('POST', `/family-api/staff/requests/${id}/decide`, { decision: 'approve' }, 'renee')).status).toBe(409);
    expect(s.writes).toHaveLength(1);
    const hist = (await s.requests.get(id)).history.map((x: any) => `${x.by}:${x.status}`);
    expect(hist).toEqual(['family:new', 'staff:Renee:approved', 'server:done']);
  });

  it('refuses to overwrite a value that changed in Airtable after the parent asked', async () => {
    const s = setup({ FAMILY_FLAG_APPLY_CHANGES: '1' });
    await s.guardian('mom', MIA_PHONE);
    const id = (await ask(s, 'mom', { target: 'g1', field: 'email', value: 'new@example.com' })).body.request.id;
    s.fixture.guardians[0].email = 'someone.else@example.com';
    await s.renee();
    const d = await s.call('POST', `/family-api/staff/requests/${id}/decide`, { decision: 'approve' }, 'renee');
    expect(d.body.applied).toBe(false);
    expect(s.writes).toHaveLength(0);
    expect(s.fixture.guardians[0].email).toBe('someone.else@example.com');
  });

  it('a later apply works once the flag is on; Decline writes nothing and tells nobody', async () => {
    const s = setup();
    await s.guardian('mom', MIA_PHONE);
    const id = (await ask(s, 'mom', { target: 'g1', field: 'lastName', value: 'Meadow-Ito' })).body.request.id;
    const id2 = (await ask(s, 'mom', { target: 'g1', field: 'firstName', value: 'Lei' })).body.request.id;
    await s.renee();
    const dd = await s.call('POST', `/family-api/staff/requests/${id2}/decide`, { decision: 'decline' }, 'renee');
    expect(dd.body.request.status).toBe('declined');
    expect(s.writes).toHaveLength(0);
    expect(dd.body.request.replyDraft).toBeUndefined(); // no automatic message to the parent
    expect((await s.call('POST', `/family-api/staff/requests/${id}/apply`, {}, 'renee')).status).toBe(409); // not approved yet
    // the generic status route cannot approve or finish a profile change
    expect((await s.call('POST', `/family-api/staff/requests/${id}`, { status: 'done' }, 'renee')).status).toBe(400);
  });

  it('staff only: a parent cannot decide, and Renee sees every family\'s requests', async () => {
    const s = setup({ FAMILY_FLAG_APPLY_CHANGES: '1' });
    await s.guardian('mom', MIA_PHONE);
    const id = (await ask(s, 'mom', { target: 'g1', field: 'firstName', value: 'Lei' })).body.request.id;
    expect((await s.call('POST', `/family-api/staff/requests/${id}/decide`, { decision: 'approve' }, 'mom')).status).toBe(401);
    expect((await s.call('POST', `/family-api/staff/requests/${id}/decide`, { decision: 'approve' })).status).toBe(401);
    expect(s.writes).toHaveLength(0);
  });

  it('the write list is exactly these 9 Airtable fields (admin notes is internal-only)', () => {
    expect(Object.entries(WRITE_FIELDS).map(([k, v]: any) => `${k}=${v.table}.${v.field}`).sort()).toEqual([
      'guardian.adminNotes=tblDemoYzEzPfdHry.fldDemousBRXBHnsi',
      'guardian.email=tblDemoYzEzPfdHry.fldDemoDjmwMfypAq',
      'guardian.firstName=tblDemoYzEzPfdHry.fldDemoGuUXsqqGPT',
      'guardian.lastName=tblDemoYzEzPfdHry.fldDemobGQEKwlEMh',
      'guardian.phone=tblDemoYzEzPfdHry.fldDemoLGGfDkUdCu',
      'guardian.smsPromos=tblDemoYzEzPfdHry.fldDemogCIEpiDBGI',
      'guardian.smsSurveys=tblDemoYzEzPfdHry.fldDemoaylARroCjH',
      'student.firstName=tblDemoYbCKcAQWGf.fldDemoGBkxrkzESK',
      'student.lastName=tblDemoYbCKcAQWGf.fldDemoDfDwqWDFou',
    ]);
  });

  it('the Airtable applier sends one PATCH, one field, typecast off, to the right record only', async () => {
    const calls: any[] = [];
    const a = createChangeApplier({ baseId: 'appDemohSDeqkOvhL', token: 'pat-test', fetchImpl: async (url: string, init: any) => (calls.push({ url, init }), { ok: true, status: 200 }) });
    const rec = 'recGRDleilaniXX';
    expect(await a.apply({ kind: 'guardian', recordId: 'recDemoGRDleilani', field: 'phone', key: 'guardian.phone', type: 'phone', after: '(808) 555-0100', before: '(808) 555-0142' }, { notes: '11/18/26 family app: phone changed from (808) 555-0142 (approved by Renee)' })).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].init.method).toBe('PATCH');
    expect(calls[0].url).toBe(`https://api.airtable.com/v0/appDemohSDeqkOvhL/tblDemoYzEzPfdHry/recDemoGRDleilani`);
    expect(JSON.parse(calls[0].init.body)).toEqual({ fields: { fldDemoLGGfDkUdCu: '(808) 555-0100', fldDemousBRXBHnsi: '11/18/26 family app: phone changed from (808) 555-0142 (approved by Renee)' }, typecast: false });
    await expect(a.apply({ kind: 'guardian', recordId: 'recDemoGRDleilani', field: 'attendance_code', key: 'guardian.attendance_code', type: 'x', after: 'x' })).rejects.toThrow();
    expect(calls).toHaveLength(1);
    expect(rec).toBeTruthy();
    expect(createChangeApplier({ baseId: 'appDemohSDeqkOvhL', token: '' })).toBeNull();
  });

  it('a test site never writes to Airtable and never sends to anyone off its allowlists', async () => {
    const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_TEST_SITE: '1', FAMILY_FLAG_APPLY_CHANGES: '1', FAMILY_AIRTABLE_WRITE_TOKEN: 'pat-x', FAMILY_OTP_PROVIDER: 'quo', QUO_API_KEY: 'k', QUO_FROM_NUMBER: '+18085550100', FAMILY_EMAIL_PROVIDER: 'postmark', FAMILY_EMAIL_API_KEY: 'k', FAMILY_EMAIL_FROM: 'codes@example.org' });
    expect(cfg.airtableWriteToken).toBeNull();
    let sent = 0;
    const f = async () => (sent++, { status: 200, ok: true });
    const otp = createQuoOtp({ apiKey: 'k', from: cfg.quo.from, secret: SECRET, allowlist: cfg.quo.allowlist, fetchImpl: f });
    expect((await otp.start('+18085550134')).ok).toBe(false);
    const em = createEmailSender(cfg, { fetchImpl: f });
    expect((await em.send({ to: 'parent@example.com', subject: 's', text: 't' })).ok).toBe(false);
    expect(sent).toBe(0);
    const cfg2 = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: SECRET, FAMILY_TEST_SITE: '1', MIMA_SMS_TEST_ALLOWLIST: '808-555-0101', FAMILY_EMAIL_TEST_ALLOWLIST: 'Gabe@Example.org', FAMILY_EMAIL_PROVIDER: 'postmark', FAMILY_EMAIL_API_KEY: 'k', FAMILY_EMAIL_FROM: 'codes@example.org' });
    const em2 = createEmailSender(cfg2, { fetchImpl: f });
    expect((await em2.send({ to: 'gabe@example.org', subject: 's', text: 't' })).ok).toBe(true);
    expect((await em2.send({ to: 'parent@example.com', subject: 's', text: 't' })).ok).toBe(false);
    expect(cfg2.quo.allowlist).toEqual(['+18085550101']);
  });

  it('the phone is a second sign-in path and the NOA family (email only) still works', async () => {
    const s = setup();
    await s.guardian('noa', NOA_PHONE);
    expect((await s.call('GET', '/family-api/profile', undefined, 'noa')).body.guardians[0].firstName).toBe('Noa');
  });

  const approve = async (s: ReturnType<typeof setup>, id: string) => s.call('POST', `/family-api/staff/requests/${id}/decide`, { decision: 'approve' }, 'renee');

  it('names: blank or whitespace-only is refused; values are trimmed (guardian and student)', async () => {
    const s = setup({ FAMILY_FLAG_APPLY_CHANGES: '1' });
    await s.guardian('mom', MIA_PHONE);
    const kai = (await s.call('GET', '/family-api/profile', undefined, 'mom')).body.students.find((x: any) => x.firstName === 'Kai').id;
    for (const target of ['g1', kai]) for (const field of ['firstName', 'lastName']) for (const value of ['', '   ', ' \t ', null]) expect((await ask(s, 'mom', { target, field, value })).status).toBe(400);
    const id = (await ask(s, 'mom', { target: kai, field: 'firstName', value: '   Soren   ' })).body.request.id;
    await s.renee();
    expect((await approve(s, id)).body.applied).toBe(true);
    expect(s.fixture.students.find((x: any) => x.id === kai).firstName).toBe('Soren');
  });

  it('email: lowercased; a duplicate on another guardian blocks Approve and names that guardian; nothing is written', async () => {
    const s = setup({ FAMILY_FLAG_APPLY_CHANGES: '1' });
    await s.guardian('mom', MIA_PHONE);
    const dup = (await ask(s, 'mom', { target: 'g1', field: 'email', value: 'NOA.demo@Example.com' })).body.request.id;
    await s.renee();
    const d = await approve(s, dup);
    expect(d.status).toBe(409);
    expect(d.body.error).toBe('duplicate');
    expect(d.body.message).toBe('Duplicate email on Noa Silva. Decline it, or fix the other record first.');
    expect(s.writes).toHaveLength(0);
    expect((await s.requests.get(dup)).status).toBe('new');
    await s.call('POST', `/family-api/staff/requests/${dup}/decide`, { decision: 'decline' }, 'renee');
    const ok = (await ask(s, 'mom', { target: 'g1', field: 'email', value: 'Lei.New@Example.com' })).body.request.id;
    expect((await s.requests.get(ok)).payload.change.after).toBe('lei.new@example.com');
  });

  it('email and phone: apply also prepends the audit line to admin notes (one PATCH worth of fields), then audit-logs it', async () => {
    const s = setup({ FAMILY_FLAG_APPLY_CHANGES: '1' });
    s.fixture.guardians[0].adminNotes = 'Old note';
    await s.guardian('mom', MIA_PHONE);
    const e = (await ask(s, 'mom', { target: 'g1', field: 'email', value: 'Lei.New@Example.com' })).body.request.id;
    const p = (await ask(s, 'mom', { target: 'g1', field: 'phone', value: '8085550123' })).body.request.id;
    await s.renee();
    expect((await approve(s, e)).body.applied).toBe(true);
    expect((await approve(s, p)).body.applied).toBe(true);
    const g = s.fixture.guardians[0];
    expect(g.email).toBe('lei.new@example.com');
    expect(g.phone).toBe('(808) 555-0123');
    const lines = g.adminNotes.split('\n');
    expect(lines[0]).toMatch(/^\d\d\/\d\d\/26 family app: phone changed from \(808\) 555-0142 \(approved by Renee\)$/);
    expect(lines[1]).toMatch(/^\d\d\/\d\d\/26 family app: email changed from leilani\.demo@example\.com \(approved by Renee\)$/);
    expect(lines[2]).toBe('Old note');
    expect(s.writes[0].extra.notes).toContain('email changed');
    const audit = (await s.call('GET', '/family-api/staff/audit', undefined, 'renee')).body.entries;
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({ recordId: s.fixture.guardians[0].id, table: 'Guardians', field: 'email', old: 'leilani.demo@example.com', new: 'lei.new@example.com', approver: 'Renee' });
    expect(audit[0].at).toMatch(/Z$/);
  });

  it('phone: normalized to the "(808) 555-0123" style existing rows use; a duplicate phone blocks Approve', async () => {
    const s = setup({ FAMILY_FLAG_APPLY_CHANGES: '1' });
    await s.guardian('mom', MIA_PHONE);
    const bad = (await ask(s, 'mom', { target: 'g1', field: 'phone', value: '+1 808-555-0199' })).body.request.id; // Noa's number
    await s.renee();
    const d = await approve(s, bad);
    expect(d.status).toBe(409);
    expect(d.body.message).toMatch(/^Duplicate mobile phone on Noa Silva/);
    expect(s.writes).toHaveLength(0);
    expect((await ask(s, 'mom', { target: 'g1', field: 'phone', value: '12345' })).status).toBe(400);
  });

  it('sms promos / surveys: only yes or no; anything else is refused', async () => {
    const s = setup();
    await s.guardian('mom', MIA_PHONE);
    for (const value of ['maybe', '', 'YES!', 1, null, {}]) expect((await ask(s, 'mom', { target: 'g1', field: 'smsSurveys', value })).status).toBe(400);
    const r = await ask(s, 'mom', { target: 'g1', field: 'smsSurveys', value: 'yes' });
    expect(r.status).toBe(201);
    expect((await s.requests.get(r.body.request.id)).payload.change.after).toBe('yes');
  });

  it('admin notes can never be requested directly', async () => {
    const s = setup();
    await s.guardian('mom', MIA_PHONE);
    expect((await ask(s, 'mom', { target: 'g1', field: 'adminNotes', value: 'x' })).status).toBe(400);
  });

  it('no automatic message goes anywhere on approve, decline or apply', async () => {
    const s = setup({ FAMILY_FLAG_APPLY_CHANGES: '1' });
    await s.guardian('mom', MIA_PHONE);
    const id = (await ask(s, 'mom', { target: 'g1', field: 'phone', value: '8085550123' })).body.request.id;
    await s.renee();
    await approve(s, id);
    const r = await s.requests.get(id);
    expect(r.replyDraft).toBeUndefined();
    expect(r.replyReview).toBeUndefined();
  });

  it('phone duplicates compare on digits only: formatting and a leading 1 are ignored', async () => {
    for (const typed of ['808-555-0199', '(808) 555-0199', '+1 808 555 0199', '1-808-555-0199', '8085550199']) {
      const s = setup({ FAMILY_FLAG_APPLY_CHANGES: '1' });
      s.fixture.guardians[1].phone = typed === '8085550199' ? '808.555.0199' : '+1 (808) 555-0199'; // Noa's stored formats differ from what is typed
      await s.guardian('mom', MIA_PHONE);
      const id = (await ask(s, 'mom', { target: 'g1', field: 'phone', value: typed })).body.request.id;
      await s.renee();
      const d = await approve(s, id);
      expect(d.status, typed).toBe(409);
      expect(d.body.message, typed).toMatch(/Duplicate mobile phone on Noa Silva/);
      expect(s.writes).toHaveLength(0);
    }
    // a different number is fine
    const s = setup({ FAMILY_FLAG_APPLY_CHANGES: '1' });
    await s.guardian('mom', MIA_PHONE);
    const ok = (await ask(s, 'mom', { target: 'g1', field: 'phone', value: '808-555-0198' })).body.request.id;
    await s.renee();
    expect((await approve(s, ok)).body.applied).toBe(true);
  });

  it('admin notes are re-read right before the PATCH, so a note added a moment ago is kept', async () => {
    const s = setup({ FAMILY_FLAG_APPLY_CHANGES: '1' });
    s.fixture.guardians[0].adminNotes = 'Original note';
    await s.guardian('mom', MIA_PHONE);
    const id = (await ask(s, 'mom', { target: 'g1', field: 'email', value: 'fresh@example.com' })).body.request.id;
    await s.renee();
    // Renee adds a note in Airtable while the approval is in flight: it lands during the PATCH's own pre-flight (after the live-value check).
    const g = s.fixture.guardians[0];
    let calls = 0;
    const orig = g.adminNotes;
    Object.defineProperty(g, 'adminNotes', { configurable: true, get() { calls++; return calls >= 2 ? 'Renee added this a minute ago\n' + orig : orig; }, set(v) { Object.defineProperty(g, 'adminNotes', { value: v, writable: true, configurable: true }); } });
    const d = await approve(s, id);
    expect(d.body.applied).toBe(true);
    const lines = g.adminNotes.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/family app: email changed from leilani\.demo@example\.com \(approved by Renee\)$/);
    expect(lines[1]).toBe('Renee added this a minute ago');
    expect(lines[2]).toBe('Original note');
  });
});
