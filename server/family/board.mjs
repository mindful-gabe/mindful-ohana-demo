// Phase 4: studio events with guardian RSVP, and the Opportunities board. Both are OFF by default
// (FAMILY_FLAG_STUDIO_EVENTS, FAMILY_FLAG_OPPORTUNITIES).
// Hard rules (enforced in boardRoutes.mjs, tested in tests/family/board.test.ts):
//  1. Only staff create studio events. Only guardians RSVP, and only for their own children. Kids get a read-only
//     "my events" list of what their grown-up said yes to.
//  2. Opportunities are seen by signed-in member guardians only. Kid sessions have no opportunities route at all.
//  3. Nothing shows until staff approve it. Business listings also need three staff checks (business is real, a grown-up
//     stays involved, it fits Hawaiʻi child-labor rules).
//  4. No contact info in any listing text (phones, emails, addresses, handles are refused). Interest goes to the studio
//     as a Family Request, and Renee connects the family. Optional website is https only, shown to guardians only.
import crypto from 'node:crypto';
import { screenKidText } from './kidsFilter.mjs';

export const EVENT_KINDS = Object.freeze(['open_mat', 'belt_test', 'potluck', 'tournament', 'seminar', 'other']);
export const RSVP_STATUSES = Object.freeze(['going', 'maybe', 'no']);
export const OPP_CATEGORIES = Object.freeze({
  schools: Object.freeze(['alternative_school', 'enrichment', 'homeschool_class', 'camp']),
  business: Object.freeze(['apprenticeship', 'kid_market', 'workshop', 'job_shadow', 'volunteer', 'other']),
});
export const OPP_DEFAULT_DAYS = 90;
export const BUSINESS_CHECKS = Object.freeze(['orgVerified', 'guardianInvolved', 'laborRulesOk']);

export const newBoardId = (prefix) => `${prefix}_${crypto.randomBytes(12).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 16)}`;
export const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const cleanPara = (v, max) => String(v ?? '').replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

export class BoardError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Listing text must carry no contact info and no rude words (it's a kids' studio). Returns the first problem or null. */
export function listingProblem(fields) {
  for (const [name, v] of Object.entries(fields)) {
    if (!v) continue;
    const sc = screenKidText(v, { maxLen: 2000 });
    if (sc.flags.some((f) => f.startsWith('contact_'))) return `Please take the phone number, email, address, link or handle out of “${name}”. Families ask through the studio, and you can add a website below.`;
    if (sc.flags.includes('profanity') || sc.flags.includes('severe')) return `Please reword “${name}”.`;
  }
  return null;
}
export function cleanWebsite(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return undefined;
    return u.toString().slice(0, 300);
  } catch {
    return undefined;
  }
}
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
const isTime = (v) => typeof v === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(v);

/** Validate a staff-created studio event. Throws BoardError. */
export function cleanEvent(b, { today, classIds = [] }) {
  const kind = EVENT_KINDS.includes(b.kind) ? b.kind : 'other';
  const title = clean(b.title, 80);
  const place = clean(b.place, 80) || 'MiMA studio, Kihei';
  const details = cleanPara(b.details, 1200);
  if (!title) throw new BoardError(400, 'bad_payload', 'Add a title.');
  if (!isDate(b.date) || b.date < today) throw new BoardError(400, 'bad_date', 'Pick a date from today on.');
  if (!isTime(b.time)) throw new BoardError(400, 'bad_time', 'Add a start time (like 10:00).');
  if (b.endTime && !isTime(b.endTime)) throw new BoardError(400, 'bad_time', 'End time looks wrong.');
  if (b.rsvpBy && (!isDate(b.rsvpBy) || b.rsvpBy > b.date)) throw new BoardError(400, 'bad_date', 'RSVP-by must be on or before the event.');
  const p = listingProblem({ title, place, details });
  if (p) throw new BoardError(400, 'no_contact', p);
  const capacity = b.capacity == null || b.capacity === '' ? null : Math.max(1, Math.min(500, Math.floor(Number(b.capacity)) || 0)) || null;
  const forClassIds = (Array.isArray(b.forClassIds) ? b.forClassIds : []).filter((id) => classIds.includes(id)).slice(0, 20);
  return { kind, title, date: b.date, time: b.time, endTime: b.endTime || null, place, details, capacity, rsvpBy: b.rsvpBy || null, forClassIds, ages: clean(b.ages, 40) || 'All ages' };
}

/** Validate an opportunity listing (staff- or member-submitted). Throws BoardError. */
export function cleanOpportunity(b) {
  const category = Object.hasOwn(OPP_CATEGORIES, b.category) ? b.category : null;
  if (!category) throw new BoardError(400, 'bad_payload', 'Pick “Alternative schools and programs” or “Local business opportunities for kids”.');
  const type = OPP_CATEGORIES[category].includes(b.type) ? b.type : category === 'schools' ? 'enrichment' : 'other';
  const f = { title: clean(b.title, 80), org: clean(b.org, 80), summary: clean(b.summary, 200), details: cleanPara(b.details, 1200), area: clean(b.area, 60), when: clean(b.when, 80), cost: clean(b.cost, 60) };
  if (!f.title || !f.org || !f.summary) throw new BoardError(400, 'bad_payload', 'Add a title, the organization and a one-line summary.');
  const p = listingProblem(f);
  if (p) throw new BoardError(400, 'no_contact', p);
  const website = cleanWebsite(b.website);
  if (website === undefined) throw new BoardError(400, 'bad_website', 'The website must start with https://');
  let ageMin = Math.floor(Number(b.ageMin));
  let ageMax = Math.floor(Number(b.ageMax));
  ageMin = Number.isFinite(ageMin) ? Math.max(3, Math.min(18, ageMin)) : 5;
  ageMax = Number.isFinite(ageMax) ? Math.max(ageMin, Math.min(18, ageMax)) : 17;
  return { category, type, ...f, website, ageMin, ageMax };
}

export function memoryBoardStore() {
  const maps = new Map();
  const m = (kind) => maps.get(kind) || (maps.set(kind, new Map()), maps.get(kind));
  return {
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
/** Netlify Blobs store "family-board" (key gym/kind/id). */
export function blobsBoardStore(getStore, gym) {
  const store = getStore({ name: 'family-board', consistency: 'strong' });
  const k = (kind, id) => `${gym}/${kind}/${id}`;
  return {
    get: async (kind, id) => (await store.get(k(kind, id), { type: 'json' })) || null,
    put: (kind, obj) => store.setJSON(k(kind, obj.id), obj),
    del: (kind, id) => store.delete(k(kind, id)),
    async list(kind) {
      const { blobs } = await store.list({ prefix: `${gym}/${kind}/` });
      const out = [];
      for (const b of blobs.slice(-3000)) {
        const v = await store.get(b.key, { type: 'json' });
        if (v) out.push(v);
      }
      return out;
    },
  };
}
