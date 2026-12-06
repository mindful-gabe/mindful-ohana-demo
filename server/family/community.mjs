// Community layer (Gabe, 18 Nov 2026 6:45 AM HST).
//  - Opt-in sharing per child (default NOTHING), revocable, audit-logged.
//  - Vetted prospect access: phone OTP and/or a time-limited access grant (staff or member referral link).
//  - Recommendation requests relayed in-app (no phone/email exposed); accept -> studio introduces them.
//  - Verified record links: single recipient, expire a set time after FIRST use, revocable, every view logged.
// Everything here is server-side checked; tokens are HMAC-signed and expire; logs carry no PII.
import crypto from 'node:crypto';

export const SHARE_DEFAULT = Object.freeze({ name: 'none', photo: false, classAndRank: false, recommend: false, reviewUrl: null });
/** Only links to the family's own Google review (we never scrape reviews). */
export const REVIEW_URL_RE = /^https:\/\/(g\.page|maps\.app\.goo\.gl|(www\.)?google\.com\/maps)\/[^\s<>"']{1,300}$/;
export const NAME_LEVELS = Object.freeze(['none', 'initial', 'full']);
export const GRANT_DEFAULT_MIN = 60;
export const GRANT_MAX_MIN = 7 * 24 * 60;
export const VERIFY_TTLS = Object.freeze({ '1h': 3600_000, '1d': 86400_000, '1w': 7 * 86400_000 });
export const VERIFY_MAX_MS = 90 * 86400_000;

const b64u = (b) => Buffer.from(b).toString('base64url');
const rnd = (n = 15) => crypto.randomBytes(n).toString('base64url');

export class CommunityError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Small signed token: <kind>.<id>.<exp>.<sig>. The id points at a server record that can be revoked. */
export function signToken(kind, id, expMs, secret) {
  const body = `${kind}.${id}.${Math.floor(expMs / 1000)}`;
  return `${body}.${b64u(crypto.createHmac('sha256', secret).update(`tok:${body}`).digest()).slice(0, 32)}`;
}
export function verifyToken(token, kind, secret, now) {
  if (typeof token !== 'string' || token.length > 200) return null;
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== kind) return null;
  const body = parts.slice(0, 3).join('.');
  const expect = b64u(crypto.createHmac('sha256', secret).update(`tok:${body}`).digest()).slice(0, 32);
  const a = Buffer.from(parts[3]);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const exp = Number(parts[2]) * 1000;
  if (!Number.isFinite(exp) || exp <= now) return null;
  return { id: parts[1], exp };
}

/** Clean one child's sharing settings. Photo / class+rank / recommend need a visible name. */
export function cleanSharing(input) {
  const s = { ...SHARE_DEFAULT };
  if (!input || typeof input !== 'object') return s;
  for (const k of Object.keys(input)) if (!(k in SHARE_DEFAULT)) throw new CommunityError(400, 'bad_payload', `Unexpected field "${k}".`);
  if (input.name !== undefined) {
    if (!NAME_LEVELS.includes(input.name)) throw new CommunityError(400, 'bad_payload', 'Unknown name setting.');
    s.name = input.name;
  }
  for (const k of ['photo', 'classAndRank', 'recommend']) if (input[k] !== undefined) s[k] = input[k] === true;
  if (input.reviewUrl != null && input.reviewUrl !== '') {
    if (!REVIEW_URL_RE.test(String(input.reviewUrl))) throw new CommunityError(400, 'bad_payload', 'Paste the link to your Google review (g.page or google.com/maps).');
    s.reviewUrl = String(input.reviewUrl);
  }
  if (s.name === 'none') return { ...SHARE_DEFAULT };
  return s;
}

/** What a vetted prospect may see of one student. Data minimization: never age, birthday, schedule beyond class name. */
export function prospectView(student, share, handle, className) {
  if (!share || share.name === 'none') return null;
  const name = share.name === 'full' ? `${student.firstName} ${student.lastName}`.trim() : `${student.firstName} ${student.lastName ? student.lastName.charAt(0) + '.' : ''}`.trim();
  return {
    handle,
    name,
    photoUrl: share.photo ? student.photoUrl || null : null,
    className: share.classAndRank ? className || null : null,
    rank: share.classAndRank ? student.rank || null : null,
    recommend: !!share.recommend,
    reviewUrl: share.reviewUrl || null,
  };
}

export function memoryCommunityStore() {
  const sharing = new Map(); // studentId -> { familyId, settings, updatedAt }
  const grants = new Map(); // id -> grant
  const recs = new Map(); // id -> recommendation request
  const links = new Map(); // id -> verification link
  const audit = [];
  return {
    sharing,
    grants,
    recs,
    links,
    audit,
    async getSharing(studentId) {
      return sharing.get(studentId) ? structuredClone(sharing.get(studentId)) : null;
    },
    async setSharing(studentId, value) {
      sharing.set(studentId, structuredClone(value));
    },
    async listShared() {
      return [...sharing.entries()].filter(([, v]) => v.settings.name !== 'none').map(([id, v]) => ({ studentId: id, ...structuredClone(v) }));
    },
    async putGrant(g) {
      grants.set(g.id, structuredClone(g));
    },
    async getGrant(id) {
      return grants.get(id) ? structuredClone(grants.get(id)) : null;
    },
    async putRec(r) {
      recs.set(r.id, structuredClone(r));
    },
    async getRec(id) {
      return recs.get(id) ? structuredClone(recs.get(id)) : null;
    },
    async allRecs() {
      return [...recs.values()].map((r) => structuredClone(r));
    },
    async listGrants() {
      return [...grants.values()].map((g) => structuredClone(g));
    },
    async listLinks() {
      return [...links.values()].map((l) => structuredClone(l));
    },
    async recsForFamily(familyId) {
      return [...recs.values()].filter((r) => r.familyId === familyId).map((r) => structuredClone(r));
    },
    async putLink(l) {
      links.set(l.id, structuredClone(l));
    },
    async getLink(id) {
      return links.get(id) ? structuredClone(links.get(id)) : null;
    },
    async linksForFamily(familyId) {
      return [...links.values()].filter((l) => l.familyId === familyId).map((l) => structuredClone(l));
    },
    async log(entry) {
      audit.push(structuredClone(entry));
    },
  };
}

export const newId = (p) => `${p}_${rnd(12)}`;
export { rnd };

/** Netlify Blobs store for the community layer (one store per gym prefix). Same interface as memoryCommunityStore. */
export function blobsCommunityStore(getStore, gym) {
  const store = getStore({ name: 'family-community', consistency: 'strong' });
  const k = (kind, id) => `${gym}/${kind}/${id}`;
  const get = (kind, id) => store.get(k(kind, id), { type: 'json' }).then((v) => v || null);
  async function all(kind, limit = 2000) {
    const { blobs } = await store.list({ prefix: `${gym}/${kind}/` });
    const out = [];
    for (const b of blobs.slice(-limit)) {
      const v = await store.get(b.key, { type: 'json' });
      if (v) out.push({ key: b.key.slice(`${gym}/${kind}/`.length), v });
    }
    return out;
  }
  return {
    getSharing: (id) => get('sharing', id),
    setSharing: (id, v) => store.setJSON(k('sharing', id), v),
    listShared: async () => (await all('sharing')).filter(({ v }) => v.settings && v.settings.name !== 'none').map(({ key, v }) => ({ studentId: key, ...v })),
    putGrant: (g) => store.setJSON(k('grant', g.id), g),
    getGrant: (id) => get('grant', id),
    putRec: (r) => store.setJSON(k('rec', r.id), r),
    getRec: (id) => get('rec', id),
    allRecs: async () => (await all('rec', 500)).map(({ v }) => v),
    listGrants: async () => (await all('grant', 2000)).map(({ v }) => v),
    listLinks: async () => (await all('link', 2000)).map(({ v }) => v),
    recsForFamily: async (fam) => (await all('rec', 500)).map(({ v }) => v).filter((r) => r.familyId === fam),
    putLink: (l) => store.setJSON(k('link', l.id), l),
    getLink: (id) => get('link', id),
    linksForFamily: async (fam) => (await all('link', 500)).map(({ v }) => v).filter((l) => l.familyId === fam),
    // Audit entries carry only hashed tags (no names, phones, emails).
    log: (entry) => store.setJSON(k('audit', `${entry.at || new Date().toISOString()}-${Math.random().toString(36).slice(2, 8)}`), entry),
  };
}
