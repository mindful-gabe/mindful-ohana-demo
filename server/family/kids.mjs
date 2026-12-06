// Phase 2 "Mindful Families": kid accounts, kid-to-kid chat, guardian oversight, island events board.
// Hard rules (all enforced server-side in kidsRoutes.mjs, tested in tests/family/kids.test.ts):
//  1. A kid account exists only after verifiable parental consent (guardian request + staff in-person verification),
//     and only a guardian of that student creates it.
//  2. Only kid accounts can send chat messages, and only to other kid accounts. No route lets an adult (guardian, staff,
//     prospect) post into a kid conversation or open a private thread with a kid.
//  3. A friendship or group membership becomes active only when BOTH kids' guardians approved (and the invited kid said yes).
//  4. Guardians can read EVERY conversation their child is in (DMs and groups, including held messages).
//  5. Kids are never discoverable: no search, no directory; friends connect with a private friend code shared in person.
//  6. Every message passes the contact-info / profanity screen (kidsFilter.mjs); report, block and a staff queue exist.
//  7. Messages expire per the strictest retention setting among the conversation's kids.
import crypto from 'node:crypto';
import { ALL_MOVES } from './curriculum.mjs';

export const KIDS_CONSENT_VERSION = 'kids-v1';
export const RETENTION_CHOICES = Object.freeze([30, 90, 180, 365]);
export const MAX_GROUP = 12;
/** The studio move catalog = every move in the belt curriculum (curriculum.mjs). */
export const MOVES = ALL_MOVES;

const rnd = (n = 15) => crypto.randomBytes(n).toString('base64url');
export const newKidsId = (prefix) => `${prefix}_${rnd(12).replace(/[^A-Za-z0-9]/g, 'x').slice(0, 16)}`;

export class KidsError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// ---------- kid sessions: k1.<b64url json>.<hmac>; audience mima-kid (a family token can never pass as a kid token) ----------
export const KID_AUD = 'mima-kid';
export function signKidSession({ kid, sv, gym, now = Date.now(), days = 14 }, secret) {
  const payload = { aud: KID_AUD, gym, kid, sv, iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + days * 86400 };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`k1.${body}`).digest('base64url');
  return `k1.${body}.${sig}`;
}
export function verifyKidSession(token, secret, { now = Date.now(), gym } = {}) {
  if (typeof token !== 'string' || token.length > 1024) return null;
  const p = token.split('.');
  if (p.length !== 3 || p[0] !== 'k1') return null;
  const want = crypto.createHmac('sha256', secret).update(`k1.${p[1]}`).digest();
  const got = Buffer.from(p[2], 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let v;
  try {
    v = JSON.parse(Buffer.from(p[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!v || v.aud !== KID_AUD || typeof v.kid !== 'string' || (gym && v.gym !== gym) || typeof v.exp !== 'number' || v.exp * 1000 <= now) return null;
  return v;
}
export function readKidToken(req) {
  const m = /^Kid\s+(k1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(req.headers.get('authorization') || '');
  if (m) return m[1];
  const c = /(?:^|;\s*)mima_kid=(k1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/.exec(req.headers.get('cookie') || '');
  return c ? c[1] : null;
}
export const kidCookie = (token, days = 14) => `mima_kid=${token}; Path=/family-api/kids; HttpOnly; Secure; SameSite=Strict; Max-Age=${days * 86400}`;
export const KID_CLEAR_COOKIE = 'mima_kid=; Path=/family-api/kids; HttpOnly; Secure; SameSite=Strict; Max-Age=0';

// ---------- PINs ----------
export function hashPin(pin, salt = crypto.randomBytes(16).toString('base64url')) {
  return { salt, hash: crypto.scryptSync(String(pin), salt, 32).toString('base64url') };
}
export function checkPin(pin, { salt, hash }) {
  const got = crypto.scryptSync(String(pin), salt, 32);
  const want = Buffer.from(hash, 'base64url');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
const WEAK = new Set(['000000', '111111', '123456', '654321', '121212', '112233', '123123', '222222', '999999', '696969']);
export function pinProblem(pin) {
  if (!/^\d{6}$/.test(String(pin))) return 'Use a 6-digit PIN.';
  if (WEAK.has(String(pin)) || /^(\d)\1+$/.test(String(pin))) return 'That PIN is too easy to guess. Try another.';
  return null;
}

// Friend codes: no name, no age, unambiguous letters. Shared in person ("my friend code is MM-7KQ4P").
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newFriendCode() {
  const b = crypto.randomBytes(5);
  return 'MM-' + [...b].map((x) => CODE_ABC[x % CODE_ABC.length]).join('');
}
export function newDeviceCode() {
  const b = crypto.randomBytes(8);
  return [...b].map((x) => CODE_ABC[x % CODE_ABC.length]).join('').replace(/^(.{4})/, '$1-');
}

/** Usernames are for sign-in only (never shown to other kids). */
export function usernameProblem(u, { lastName = '' } = {}) {
  const v = String(u || '').toLowerCase();
  if (!/^[a-z][a-z0-9_]{3,19}$/.test(v)) return 'Use 4–20 letters, numbers or _ (start with a letter).';
  if (/\d{4,}/.test(v)) return 'Please avoid long numbers (like birthdays or phone numbers).';
  if (lastName && lastName.length >= 3 && v.includes(lastName.toLowerCase())) return 'Please leave the last name out of the username.';
  return null;
}

/** Conversation id for two friends = the friendship id; for groups = the group id. */
export const isGroupId = (id) => /^kg_/.test(id);

// ---------- store: tiny KV with kinds (consent, kid, link, group, msg, mod, event, code, audit) ----------
export function memoryKidsStore() {
  const maps = new Map();
  const m = (kind) => maps.get(kind) || (maps.set(kind, new Map()), maps.get(kind));
  return {
    maps,
    async get(kind, id) {
      const v = m(kind).get(id);
      return v ? structuredClone(v) : null;
    },
    async put(kind, obj) {
      m(kind).set(obj.id, structuredClone(obj));
    },
    async del(kind, id) {
      m(kind).delete(id);
    },
    async list(kind) {
      return [...m(kind).values()].map((v) => structuredClone(v));
    },
  };
}
export function blobsKidsStore(getStore, gym) {
  const store = getStore({ name: 'family-kids', consistency: 'strong' });
  const k = (kind, id) => `${gym}/${kind}/${id}`;
  return {
    get: async (kind, id) => (await store.get(k(kind, id), { type: 'json' })) || null,
    put: (kind, obj) => store.setJSON(k(kind, obj.id), obj),
    del: (kind, id) => store.delete(k(kind, id)),
    async list(kind) {
      const { blobs } = await store.list({ prefix: `${gym}/${kind}/` });
      const out = [];
      for (const b of blobs.slice(-5000)) {
        const v = await store.get(b.key, { type: 'json' });
        if (v) out.push(v);
      }
      return out;
    },
  };
}

/** What another kid may see of a kid (friends only): display name, avatar initials, belt, moves. Never surname, class time, age. */
export function kidPublic(k) {
  return { id: k.id, name: k.displayName, avatar: k.avatar || null, rank: k.rank || null, favoriteMoves: k.favoriteMoves || [], techniques: k.techniques || [] };
}
