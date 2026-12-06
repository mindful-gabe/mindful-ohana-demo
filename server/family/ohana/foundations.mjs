// Mindful Ohana Part D2: the SHARED foundations that
// photos, kid accounts and the later social phase all use, so nothing needs rework later. Server side only, no UI of its own.
//   * keys       opaque HMAC keys for students / guardians / households (never names or Airtable ids outside Airtable) (C2)
//   * audit      ONE audit line format: { at, actor, action, targetKey, before, after, expiresAt } (C8), kept 2 years
//   * household  guardians + students linked by guardian_N_to; primary = guardian_1; approvalMode any|both (C1, C2, D2.4)
//   * consents   ONE Consent shape for every consent; VPC recorded once per guardian per child; versions -> re-consent (C3, D2.1-2)
//   * settings   ONE per-child settings record with the C4 table's fields and defaults; today's UI offers a subset (C4, D2.3)
//   * approvals  ONE Approvals model + "Waiting for your OK" list; 14-day expiry; any / both guardians (C7, D2.5)
// Store: the family stores' shape (get / put / del / list per kind). Memory in tests; Blobs today; a Postgres adapter later (C9).
// Nothing here reads or writes Airtable. Routes are behind FAMILY_FLAG_OHANA_FOUNDATIONS (off): server/family/ohana/routes.mjs.
import crypto from 'node:crypto';

const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();
export const newOhanaId = (p) => `${p}_${crypto.randomBytes(9).toString('base64url')}`;

// ---------------- keys (C2: opaque ids outside Airtable) ----------------
export function ohanaKeys(secret) {
  if (!secret || String(secret).length < 32) throw new Error('ohana keys need the family secret');
  const k = (kind, id) => `${kind}_${crypto.createHmac('sha256', secret).update(`ohana:${kind}:${id}`).digest('base64url').slice(0, 22)}`;
  return {
    student: (recId) => k('stu', recId),
    guardian: (recId) => k('gdn', recId),
    household: (sortedGuardianRecIds) => k('hh', [...sortedGuardianRecIds].sort().join(',')),
  };
}

// ---------------- audit (C8) ----------------
export const AUDIT_KEEP_DAYS = 730;
const ACTOR_RE = /^(fam:[A-Za-z0-9_-]{6,40}|kid:[A-Za-z0-9_-]{6,40}|staff:[A-Za-z][A-Za-z .'-]{0,30})$/;
const SMALL = (v) => v == null || typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && v.length <= 40 && !/\s{2,}|\n/.test(v));
/** The one audit helper. before / after hold only small values (enums, flags, ids): never names, text or image data. */
export function createAudit(store, { now = () => Date.now() } = {}) {
  return {
    async write({ actor, action, targetKey, before = null, after = null }) {
      if (!ACTOR_RE.test(String(actor))) throw new Error('bad audit actor');
      if (!/^[a-z][a-z0-9_.]{2,40}$/.test(String(action))) throw new Error('bad audit action');
      const flat = (o) => (o && typeof o === 'object' ? Object.values(o) : [o]);
      for (const v of [...flat(before), ...flat(after)]) if (!SMALL(v)) throw new Error('audit values must be small (no names, text or images)');
      const at = now();
      const line = { id: newOhanaId('oa'), at: iso(at), actor, action, targetKey: targetKey ?? null, before, after, expiresAt: iso(at + AUDIT_KEEP_DAYS * DAY) };
      await store.put('ohanaAudit', line);
      return line;
    },
  };
}

// ---------------- household (C1 / C2 / D2.4) ----------------
export const APPROVAL_MODES = Object.freeze(['any', 'both']);
/**
 * links: [{ studentId, guardianId, slot: 1 | 2 | 3 }] from guardian_N_to (Airtable record ids, read only).
 * Returns opaque keys only. primaryOf[studentKey] = the guardian_1 key (null if guardian_1 is empty).
 */
export function buildHousehold(keys, links, { approvalMode = 'any' } = {}) {
  const gids = [...new Set(links.map((l) => l.guardianId))].sort();
  const students = new Map();
  for (const l of links) {
    const sk = keys.student(l.studentId);
    const s = students.get(sk) || { studentKey: sk, guardianKeys: [], primaryKey: null };
    const gk = keys.guardian(l.guardianId);
    if (!s.guardianKeys.includes(gk)) s.guardianKeys.push(gk);
    if (Number(l.slot) === 1) s.primaryKey = gk;
    students.set(sk, s);
  }
  return {
    key: keys.household(gids),
    guardianKeys: gids.map((g) => keys.guardian(g)),
    students: [...students.values()],
    approvalMode: APPROVAL_MODES.includes(approvalMode) ? approvalMode : 'any',
  };
}
export const guardiansOf = (household, studentKey) => household.students.find((s) => s.studentKey === studentKey)?.guardianKeys ?? [];

// ---------------- consents (C3 / D2.1 / D2.2) ----------------
export const CONSENT_TYPES = Object.freeze([
  'photo_release', 'academy_photo_opt_out', 'profile_sharing', 'parent_uploads_of_my_child', 'face_tagging',
  'kid_account', 'kid_posting', 'kid_connections', 'kid_messaging', 'ai_moderation_processing', 'weekly_email',
]);
/** The wording version each consent is valid for. A material change bumps the version: older consents stop counting (re-consent). */
export const CONSENT_VERSIONS = Object.freeze(Object.fromEntries(CONSENT_TYPES.map((t) => [t, 1])));
/** Consents about a CHILD's data or presence: they point at that guardian's verified parental consent (VPC) for that child. */
export const NEEDS_VPC = Object.freeze(new Set(['photo_release', 'profile_sharing', 'parent_uploads_of_my_child', 'face_tagging', 'kid_account', 'kid_posting', 'kid_connections', 'kid_messaging', 'ai_moderation_processing']));
export const AGREED_VIA = Object.freeze(['app', 'paper', 'front_desk', 'video_call']);
export const VERIFICATION_METHODS = Object.freeze(['id_checked', 'known_to_staff', 'signed_form', 'video_call']);
const KEY_RE = /^(stu|gdn)_[A-Za-z0-9_-]{10,40}$/;
const STAFF_RE = /^[A-Za-z][A-Za-z .'-]{0,30}$/;

export function createConsents(store, { now = () => Date.now(), audit } = {}) {
  const all = () => store.list('consent');
  const live = (c) => !c.withdrawnAt;
  async function vpcFor(studentKey, guardianKey) {
    return (await all()).filter((c) => c.type === 'vpc' && live(c) && c.studentKey === studentKey && c.guardianKey === guardianKey).sort((a, b) => b.agreedAt.localeCompare(a.agreedAt))[0] ?? null;
  }
  return {
    vpcFor,
    /**
     * Verified parental consent, ONCE per guardian per child (the in-person check). Staff record HOW it was checked;
     * no ID copies are ever stored (any extra field is refused). A second call returns the existing record.
     */
    async recordVpc({ studentKey, guardianKey, verifiedBy, verificationMethod, agreedVia = 'front_desk', ...extra }) {
      if (Object.keys(extra).length) throw new Error('vpc: unexpected fields (no ID copies or notes are stored)');
      if (!KEY_RE.test(studentKey) || !KEY_RE.test(guardianKey)) throw new Error('vpc: bad keys');
      if (!VERIFICATION_METHODS.includes(verificationMethod) || !AGREED_VIA.includes(agreedVia) || !STAFF_RE.test(String(verifiedBy))) throw new Error('vpc: bad verification');
      const existing = await vpcFor(studentKey, guardianKey);
      if (existing) return existing;
      const at = iso(now());
      const c = { id: newOhanaId('cv'), studentKey, guardianKey, type: 'vpc', value: true, version: 1, agreedAt: at, agreedVia, verifiedBy, verifiedAt: at, verificationMethod, withdrawnAt: null, supersedes: null, vpcId: null, createdAt: at };
      await store.put('consent', c);
      await audit?.write({ actor: `staff:${verifiedBy}`, action: 'consent.vpc', targetKey: studentKey, after: { method: verificationMethod } });
      return c;
    },
    /** A feature consent (or opt-out). Child-data consents need that guardian's VPC for that child and point to it. */
    async record({ studentKey, guardianKey, type, value, agreedVia = 'app', actor }) {
      if (!CONSENT_TYPES.includes(type)) throw new Error('consent: unknown type');
      if (!KEY_RE.test(studentKey) || !KEY_RE.test(guardianKey) || typeof value !== 'boolean' || !AGREED_VIA.includes(agreedVia)) throw new Error('consent: bad input');
      const vpc = NEEDS_VPC.has(type) && value ? await vpcFor(studentKey, guardianKey) : null;
      if (NEEDS_VPC.has(type) && value && !vpc) return { ok: false, error: 'vpc_needed' };
      const prev = await this.current(studentKey, type, { anyVersion: true });
      const at = iso(now());
      const c = { id: newOhanaId('cn'), studentKey, guardianKey, type, value, version: CONSENT_VERSIONS[type], agreedAt: at, agreedVia, verifiedBy: null, verifiedAt: null, verificationMethod: null, withdrawnAt: null, supersedes: prev?.id ?? null, vpcId: vpc?.id ?? null, createdAt: at };
      await store.put('consent', c);
      await audit?.write({ actor: actor || `fam:${guardianKey.slice(4, 26)}`, action: 'consent.set', targetKey: studentKey, before: prev ? { type, value: prev.value } : null, after: { type, value } });
      return { ok: true, consent: c };
    },
    /** Withdraw (never delete: the record is the legal history). */
    async withdraw(id, { actor } = {}) {
      const c = await store.get('consent', id);
      if (!c || c.withdrawnAt) return null;
      c.withdrawnAt = iso(now());
      await store.put('consent', c);
      await audit?.write({ actor: actor || 'staff:system', action: 'consent.withdraw', targetKey: c.studentKey, before: { type: c.type, value: c.value }, after: { type: c.type, value: null } });
      return c;
    },
    /** The consent in force for a child and type (any guardian of the household), or null. Old versions don't count. */
    async current(studentKey, type, { anyVersion = false } = {}) {
      const list = (await all()).filter((c) => c.type === type && c.studentKey === studentKey && live(c) && (anyVersion || c.version === CONSENT_VERSIONS[type]));
      // The newest wins; on the same timestamp the one that supersedes the other wins (never a random id order).
      const replaced = new Set(list.map((c) => c.supersedes).filter(Boolean));
      const heads = list.filter((c) => !replaced.has(c.id));
      return (heads.length ? heads : list).sort((a, b) => b.agreedAt.localeCompare(a.agreedAt))[0] ?? null;
    },
    async granted(studentKey, type) {
      return (await this.current(studentKey, type))?.value === true;
    },
  };
}

// ---------------- per-child settings (C4 / D2.3) ----------------
/** The C4 table: field -> allowed values and default. ONE record per child. */
export const CHILD_SETTINGS = Object.freeze({
  academyPhotoOptOut: { values: [false, true], default: false },
  profileVisible: { values: ['off', 'household', 'connections', 'all_members'], default: 'off' },
  parentUploadsOfMyChild: { values: ['off', 'connections', 'all_members'], default: 'off' },
  canPost: { values: ['off', 'with_approval'], default: 'off' }, // there is no "without approval" for minors
  connections: { values: ['off', 'with_guardian_approval'], default: 'off' },
  comments: { values: ['off', 'connections_screened', 'connections_i_approve_first'], default: 'off' },
  messaging: { values: ['off', 'approved_friends'], default: 'off' },
  quietHours: { values: null, default: '20:00-07:00' },
});
/** What today's UI may set (the rest arrive with the social phase; setting them now is refused). */
export const TODAY_OPTIONS = Object.freeze({
  academyPhotoOptOut: [false, true],
  profileVisible: ['off', 'all_members'],
  parentUploadsOfMyChild: ['off', 'all_members'],
});
export const settingsDefaults = () => Object.fromEntries(Object.entries(CHILD_SETTINGS).map(([k, v]) => [k, v.default]));
const QUIET_RE = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/;

/** Photos P1 kept its own field names (booleans). These map both ways, so no migration is needed (D2.3). */
export function fromPhotoSettings(p = {}) {
  return {
    ...(p.academyPhotoOptOut !== undefined ? { academyPhotoOptOut: !!p.academyPhotoOptOut } : {}),
    ...(p.profileVisible !== undefined ? { profileVisible: p.profileVisible === true ? 'all_members' : typeof p.profileVisible === 'string' ? p.profileVisible : 'off' } : {}),
    ...(p.allowParentUploadsOfMyChild !== undefined ? { parentUploadsOfMyChild: p.allowParentUploadsOfMyChild ? 'all_members' : 'off' } : {}),
  };
}
export function toPhotoSettings(s) {
  return { academyPhotoOptOut: !!s.academyPhotoOptOut, profileVisible: s.profileVisible !== 'off', allowParentUploadsOfMyChild: s.parentUploadsOfMyChild !== 'off' };
}

export function createChildSettings(store, { now = () => Date.now(), audit } = {}) {
  return {
    async get(studentKey) {
      const r = await store.get('childSettings', studentKey);
      return { ...settingsDefaults(), ...(r?.values || {}) };
    },
    /**
     * patch: only the fields in TODAY_OPTIONS (unless `social: true`, for the later phase), only allowed values.
     * The caller has already checked that the signed-in guardian belongs to this child.
     */
    async set(studentKey, patch, { actor, social = false } = {}) {
      const allowed = social ? CHILD_SETTINGS : TODAY_OPTIONS;
      for (const [k, v] of Object.entries(patch || {})) {
        if (!(k in allowed)) return { ok: false, error: 'not_allowed', field: k };
        const values = social ? CHILD_SETTINGS[k].values : allowed[k];
        if (k === 'quietHours' ? !QUIET_RE.test(String(v)) : !values.includes(v)) return { ok: false, error: 'bad_value', field: k };
      }
      const before = await this.get(studentKey);
      const values = { ...before, ...patch };
      await store.put('childSettings', { id: studentKey, values, updatedAt: iso(now()) });
      const changed = Object.keys(patch).filter((k) => before[k] !== values[k]);
      if (changed.length) await audit?.write({ actor, action: 'settings.set', targetKey: studentKey, before: Object.fromEntries(changed.map((k) => [k, before[k]])), after: Object.fromEntries(changed.map((k) => [k, values[k]])) });
      return { ok: true, settings: values };
    },
  };
}

// ---------------- approvals (C7 / D2.5) ----------------
export const APPROVAL_TYPES = Object.freeze(['kid_post', 'kid_media', 'kid_connection', 'group_join', 'tag_my_child', 'comment', 'friend_request']);
export const APPROVAL_DAYS = 14;

export function createApprovals(store, { now = () => Date.now(), audit } = {}) {
  /** Lazy expiry: a pending approval past 14 days is declined silently ("expired"), with no nagging. */
  const settle = async (a) => {
    if (a.state === 'pending' && Date.parse(a.expiresAt) <= now()) {
      a.state = 'expired';
      a.decidedAt = a.expiresAt;
      await store.put('approval', a);
    }
    return a;
  };
  return {
    /** needs = the guardians of the child (household); mode 'any' = one OK is enough, 'both' = every listed guardian. */
    async request({ type, subjectKey, requestedByKey, itemRef, household }) {
      if (!APPROVAL_TYPES.includes(type)) throw new Error('approval: unknown type');
      const needs = guardiansOf(household, subjectKey);
      if (!needs.length) return { ok: false, error: 'no_guardian' };
      const at = now();
      const a = { id: newOhanaId('ap'), type, subjectKey, requestedByKey, itemRef: String(itemRef), needs, mode: household.approvalMode, approvals: [], state: 'pending', decidedBy: null, decidedAt: null, createdAt: iso(at), expiresAt: iso(at + APPROVAL_DAYS * DAY) };
      await store.put('approval', a);
      return { ok: true, approval: a };
    },
    /** "Waiting for your OK": pending items this guardian can decide (expired ones drop out). */
    async waitingFor(guardianKey) {
      const out = [];
      for (const a of await store.list('approval')) {
        await settle(a);
        if (a.state === 'pending' && a.needs.includes(guardianKey) && !a.approvals.includes(guardianKey)) out.push(a);
      }
      return out.sort((x, y) => x.createdAt.localeCompare(y.createdAt));
    },
    async decide(id, guardianKey, decision) {
      const a = await store.get('approval', id);
      if (!a) return { ok: false, error: 'not_found' };
      await settle(a);
      if (a.state !== 'pending') return { ok: false, error: a.state };
      if (!a.needs.includes(guardianKey)) return { ok: false, error: 'not_yours' };
      if (decision !== 'approve' && decision !== 'decline') return { ok: false, error: 'bad_decision' };
      if (decision === 'decline') a.state = 'declined';
      else {
        if (!a.approvals.includes(guardianKey)) a.approvals.push(guardianKey);
        if (a.mode === 'any' || a.needs.every((g) => a.approvals.includes(g))) a.state = 'approved';
      }
      if (a.state !== 'pending') {
        a.decidedBy = guardianKey;
        a.decidedAt = iso(now());
      }
      await store.put('approval', a);
      await audit?.write({ actor: `fam:${guardianKey.slice(4, 26)}`, action: `approval.${decision}`, targetKey: a.subjectKey, after: { type: a.type, state: a.state } });
      return { ok: true, approval: a };
    },
  };
}
