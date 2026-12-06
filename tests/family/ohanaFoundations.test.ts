// Mindful Ohana D2: the shared consent, settings, approvals, household and audit models.
// Made-up record ids only; memory store; nothing reads or writes Airtable.
import { describe, expect, it } from 'vitest';
import {
  APPROVAL_DAYS,
  CHILD_SETTINGS,
  CONSENT_VERSIONS,
  TODAY_OPTIONS,
  buildHousehold,
  createApprovals,
  createAudit,
  createChildSettings,
  createConsents,
  fromPhotoSettings,
  ohanaKeys,
  settingsDefaults,
  toPhotoSettings,
  // @ts-expect-error plain .mjs
} from '../../server/family/ohana/foundations.mjs';
// @ts-expect-error plain .mjs
import { memoryPhotoMetaStore } from '../../server/family/photos.mjs';

const keys = ohanaKeys('x'.repeat(48));
const KID = 'recDemoevTQiBgqrv';
const SIB = 'recDemofeEtntCgkt';
const MOM = 'recDemokdLYpjTFba';
const DAD = 'recDemoMAodhcbNDO';
const links = [
  { studentId: KID, guardianId: MOM, slot: 1 },
  { studentId: KID, guardianId: DAD, slot: 2 },
  { studentId: SIB, guardianId: DAD, slot: 1 },
];
function setup() {
  let t = Date.parse('2026-11-20T20:00:00Z');
  const store = memoryPhotoMetaStore();
  const now = () => t;
  const audit = createAudit(store, { now });
  return { store, audit, now, advance: (ms: number) => (t += ms), consents: createConsents(store, { now, audit }), settings: createChildSettings(store, { now, audit }), approvals: createApprovals(store, { now, audit }) };
}

describe('keys and household (C1 / C2)', () => {
  it('opaque keys only (no Airtable ids or names); primary = guardian_1; approval mode defaults to any', () => {
    const hh = buildHousehold(keys, links);
    expect(JSON.stringify(hh)).not.toMatch(/rec[A-Z]/);
    const kid = hh.students.find((s: { studentKey: string }) => s.studentKey === keys.student(KID));
    expect(kid.primaryKey).toBe(keys.guardian(MOM));
    expect(kid.guardianKeys.sort()).toEqual([keys.guardian(MOM), keys.guardian(DAD)].sort());
    expect(hh.approvalMode).toBe('any');
    expect(buildHousehold(keys, links, { approvalMode: 'both' }).approvalMode).toBe('both');
    expect(buildHousehold(keys, links, { approvalMode: 'nope' }).approvalMode).toBe('any');
    expect(keys.student(KID)).toBe(ohanaKeys('x'.repeat(48)).student(KID)); // stable
    expect(() => ohanaKeys('short')).toThrow();
  });
});

describe('audit (C8): one format, small values only, kept 2 years', () => {
  it('refuses names / long text and bad actors', async () => {
    const { audit, store } = setup();
    const line = await audit.write({ actor: 'staff:Renee', action: 'settings.set', targetKey: 'stu_x', before: { profileVisible: 'off' }, after: { profileVisible: 'all_members' } });
    expect(Date.parse(line.expiresAt) - Date.parse(line.at)).toBe(730 * 86_400_000);
    await expect(audit.write({ actor: 'Renee', action: 'x.y.z', targetKey: null })).rejects.toThrow();
    await expect(audit.write({ actor: 'staff:Renee', action: 'note.add', targetKey: null, after: { text: 'Kalani said she is moving to Maui next month with family' } })).rejects.toThrow();
    expect(await store.list('ohanaAudit')).toHaveLength(1);
  });
});

describe('consents (C3 / D2.1-2)', () => {
  it('VPC once per guardian per child, how it was checked, never an ID copy; feature consents point to it', async () => {
    const { consents } = setup();
    const sk = keys.student(KID);
    const mom = keys.guardian(MOM);
    expect(await consents.record({ studentKey: sk, guardianKey: mom, type: 'photo_release', value: true })).toEqual({ ok: false, error: 'vpc_needed' });
    await expect(consents.recordVpc({ studentKey: sk, guardianKey: mom, verifiedBy: 'Renee', verificationMethod: 'id_checked', idPhoto: 'data:...' })).rejects.toThrow(/no ID copies/);
    const vpc = await consents.recordVpc({ studentKey: sk, guardianKey: mom, verifiedBy: 'Renee', verificationMethod: 'id_checked' });
    expect(vpc).toMatchObject({ type: 'vpc', verificationMethod: 'id_checked', agreedVia: 'front_desk', verifiedBy: 'Renee' });
    expect((await consents.recordVpc({ studentKey: sk, guardianKey: mom, verifiedBy: 'Gabe', verificationMethod: 'known_to_staff' })).id).toBe(vpc.id); // once
    const r = await consents.record({ studentKey: sk, guardianKey: mom, type: 'photo_release', value: true });
    expect(r.ok).toBe(true);
    expect(r.consent).toMatchObject({ vpcId: vpc.id, version: CONSENT_VERSIONS.photo_release });
    expect(await consents.granted(sk, 'photo_release')).toBe(true);
    // A later kid consent reuses the same VPC (no second check)
    expect((await consents.record({ studentKey: sk, guardianKey: mom, type: 'kid_account', value: true })).consent.vpcId).toBe(vpc.id);
    // Dad has no VPC of his own for this child: his child-data consent waits for one
    expect((await consents.record({ studentKey: sk, guardianKey: keys.guardian(DAD), type: 'kid_posting', value: true })).error).toBe('vpc_needed');
    // An opt-out / email preference needs no VPC
    expect((await consents.record({ studentKey: sk, guardianKey: keys.guardian(DAD), type: 'academy_photo_opt_out', value: true })).ok).toBe(true);
  });
  it('withdrawing keeps the record; a new consent supersedes the old one; a material change (new version) means re-consent', async () => {
    const { consents, store } = setup();
    const sk = keys.student(KID);
    const mom = keys.guardian(MOM);
    await consents.recordVpc({ studentKey: sk, guardianKey: mom, verifiedBy: 'Renee', verificationMethod: 'signed_form' });
    const a = (await consents.record({ studentKey: sk, guardianKey: mom, type: 'photo_release', value: true })).consent;
    const b = (await consents.record({ studentKey: sk, guardianKey: mom, type: 'photo_release', value: false })).consent;
    expect(b.supersedes).toBe(a.id);
    expect(await consents.granted(sk, 'photo_release')).toBe(false);
    await consents.withdraw(b.id, { actor: 'staff:Renee' });
    expect((await store.get('consent', b.id)).withdrawnAt).toBeTruthy(); // never deleted
    expect((await consents.current(sk, 'photo_release')).id).toBe(a.id);
    // material change: version bump -> the old consent no longer counts
    const old = { ...(await store.get('consent', a.id)), version: 0 };
    await store.put('consent', old);
    expect(await consents.current(sk, 'photo_release')).toBeNull();
  });
});

describe('per-child settings (C4 / D2.3)', () => {
  it('defaults are the C4 table; today only the photo subset can be set; minors can never post without approval', async () => {
    const { settings, store } = setup();
    const sk = keys.student(KID);
    expect(await settings.get(sk)).toEqual(settingsDefaults());
    expect(settingsDefaults()).toMatchObject({ profileVisible: 'off', canPost: 'off', quietHours: '20:00-07:00', parentUploadsOfMyChild: 'off' });
    expect(TODAY_OPTIONS.profileVisible).toEqual(['off', 'all_members']);
    expect(await settings.set(sk, { profileVisible: 'connections' }, { actor: 'staff:Renee' })).toMatchObject({ ok: false, error: 'bad_value' });
    expect(await settings.set(sk, { canPost: 'with_approval' }, { actor: 'staff:Renee' })).toMatchObject({ ok: false, error: 'not_allowed' });
    expect(CHILD_SETTINGS.canPost.values).not.toContain('without_approval');
    const ok = await settings.set(sk, { profileVisible: 'all_members', academyPhotoOptOut: true }, { actor: 'fam:abcdefghij' });
    expect(ok.settings).toMatchObject({ profileVisible: 'all_members', academyPhotoOptOut: true });
    const lines = await store.list('ohanaAudit');
    expect(lines.at(-1)).toMatchObject({ action: 'settings.set', before: { profileVisible: 'off', academyPhotoOptOut: false }, after: { profileVisible: 'all_members', academyPhotoOptOut: true } });
    // social phase later: the full table, still only allowed values
    expect((await settings.set(sk, { canPost: 'with_approval', quietHours: '19:30-07:00' }, { actor: 'fam:abcdefghij', social: true })).ok).toBe(true);
    expect((await settings.set(sk, { quietHours: '7pm' }, { actor: 'fam:abcdefghij', social: true })).error).toBe('bad_value');
  });
  it("photos P1's boolean fields map both ways with no migration", () => {
    expect(fromPhotoSettings({ profileVisible: true, academyPhotoOptOut: false, allowParentUploadsOfMyChild: true })).toEqual({ academyPhotoOptOut: false, profileVisible: 'all_members', parentUploadsOfMyChild: 'all_members' });
    expect(toPhotoSettings({ ...settingsDefaults(), profileVisible: 'household' })).toEqual({ academyPhotoOptOut: false, profileVisible: true, allowParentUploadsOfMyChild: false });
    expect(toPhotoSettings(settingsDefaults())).toEqual({ academyPhotoOptOut: false, profileVisible: false, allowParentUploadsOfMyChild: false });
  });
});

describe('approvals (C7 / D2.5): one queue, any / both guardians, 14-day silent expiry', () => {
  it('any guardian: one OK approves; only that child\'s guardians can decide; the list is "Waiting for your OK"', async () => {
    const { approvals } = setup();
    const hh = buildHousehold(keys, links);
    const r = await approvals.request({ type: 'friend_request', subjectKey: keys.student(KID), requestedByKey: keys.student(SIB), itemRef: 'fr_1', household: hh });
    expect(r.approval.needs.sort()).toEqual([keys.guardian(MOM), keys.guardian(DAD)].sort());
    expect((await approvals.waitingFor(keys.guardian(MOM))).map((a: { id: string }) => a.id)).toEqual([r.approval.id]);
    expect((await approvals.decide(r.approval.id, keys.guardian('recDemoTqJcGgwYfB'), 'approve')).error).toBe('not_yours');
    expect((await approvals.decide(r.approval.id, keys.guardian(DAD), 'approve')).approval.state).toBe('approved');
    expect(await approvals.waitingFor(keys.guardian(MOM))).toHaveLength(0);
    expect((await approvals.decide(r.approval.id, keys.guardian(MOM), 'decline')).error).toBe('approved');
  });
  it('"both of us must approve": waits for every guardian; any decline declines', async () => {
    const { approvals } = setup();
    const hh = buildHousehold(keys, links, { approvalMode: 'both' });
    const a = (await approvals.request({ type: 'tag_my_child', subjectKey: keys.student(KID), requestedByKey: 'gdn_fixture', itemRef: 'ph_1', household: hh })).approval;
    expect((await approvals.decide(a.id, keys.guardian(MOM), 'approve')).approval.state).toBe('pending');
    expect(await approvals.waitingFor(keys.guardian(MOM))).toHaveLength(0); // already said OK
    expect((await approvals.decide(a.id, keys.guardian(DAD), 'approve')).approval.state).toBe('approved');
    const b = (await approvals.request({ type: 'group_join', subjectKey: keys.student(KID), requestedByKey: 'stu_x', itemRef: 'g_1', household: hh })).approval;
    expect((await approvals.decide(b.id, keys.guardian(DAD), 'decline')).approval.state).toBe('declined');
  });
  it('after 14 days a pending approval expires quietly (no reminder, no decision possible)', async () => {
    const s = setup();
    const hh = buildHousehold(keys, links);
    const a = (await s.approvals.request({ type: 'kid_post', subjectKey: keys.student(SIB), requestedByKey: keys.student(SIB), itemRef: 'post_1', household: hh })).approval;
    expect(a.needs).toEqual([keys.guardian(DAD)]);
    s.advance(APPROVAL_DAYS * 86_400_000);
    expect(await s.approvals.waitingFor(keys.guardian(DAD))).toHaveLength(0);
    expect((await s.approvals.decide(a.id, keys.guardian(DAD), 'approve')).error).toBe('expired');
    await expect(s.approvals.request({ type: 'likes', subjectKey: 'stu_x', requestedByKey: 'stu_y', itemRef: 'x', household: hh })).rejects.toThrow();
  });
});
