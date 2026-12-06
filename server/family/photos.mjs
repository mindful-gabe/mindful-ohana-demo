// Family photos P1. Rules + small JSON store.
// ONE visibility function (canSee) decides every list, every photo view and every presigned URL. Photo bytes live in the photo
// store (photoStore.mjs: R2 or memory); this file only keeps metadata in Netlify Blobs store "family-photos" (key gym/kind/id).
// Never stored: file names, EXIF, originals, face data. Logs and audit lines use hashed ids only.
import crypto from 'node:crypto';

export const PAGE_SIZE = 24;
export const BATCH_MAX = 200;
export const LIMITS = Object.freeze({ displayMaxBytes: 2_500_000, thumbMaxBytes: 300_000, minBytes: 200 });
export const NOTIFY_KEEP_DAYS = 90;
export const NOTIFY_BATCH_MS = 30 * 60_000;
export const SETTINGS_DEFAULTS = Object.freeze({ profileVisible: false, academyPhotoOptOut: false, allowParentUploadsOfMyChild: false });
const DAY = 86_400_000;

export const newPhotoId = () => `ph_${crypto.randomBytes(12).toString('base64url')}`;
export const newId = (p) => `${p}_${crypto.randomBytes(9).toString('base64url')}`;

/** Same shape as the other family stores: get / put / del / list per kind. */
export function memoryPhotoMetaStore() {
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
/** Netlify Blobs store "family-photos" (key gym/kind/id). */
export function blobsPhotoMetaStore(getStore, gym) {
  const s = getStore({ name: 'family-photos', consistency: 'strong' });
  const k = (kind, id) => `${gym}/${kind}/${id}`;
  return {
    async get(kind, id) {
      return (await s.get(k(kind, id), { type: 'json' })) ?? null;
    },
    async put(kind, obj) {
      await s.setJSON(k(kind, obj.id), obj);
    },
    async del(kind, id) {
      await s.delete(k(kind, id));
    },
    async list(kind) {
      const { blobs } = await s.list({ prefix: `${gym}/${kind}/` });
      const out = [];
      for (const b of blobs) {
        const v = await s.get(b.key, { type: 'json' });
        if (v) out.push(v);
      }
      return out;
    },
  };
}

/**
 * THE visibility rule. viewer:
 *   { kind: 'staff' }
 *   { kind: 'family', ftag, childIds: Set }       a signed-in guardian family
 *   { kind: 'kid', childId }                       a kid session (own photos only in P1; needs FAMILY_FLAG_KID_PHOTOS)
 * ctx: { settingsOf(childId) -> settings, releaseOnFile(childId) -> boolean }
 * Non-staff never see: a deleted / unfinished / reported photo; a photo with ANY tagged child whose photo release is not on
 * file (that child falls back to staff-only); another family's opted-out child. Then:
 *   1 own child tagged -> yes;  2 own upload -> yes (P2);  3 academy photo (coach/admin) -> all signed-in families;
 *   4 another family's upload -> only through that family's shared profile (P2; not in P1).
 */
export function canSee(viewer, photo, ctx) {
  if (!photo || photo.status === 'deleted') return false;
  if (viewer?.kind === 'staff') return true;
  if (photo.status !== 'live') return false;
  const tags = (photo.tags || []).filter((t) => t.state === 'confirmed').map((t) => t.childId);
  for (const c of tags) if (!ctx.releaseOnFile(c)) return false;
  const mine = viewer?.kind === 'family' ? viewer.childIds : viewer?.kind === 'kid' ? new Set([viewer.childId]) : new Set();
  for (const c of tags) if (!mine.has(c) && ctx.settingsOf(c).academyPhotoOptOut) return false;
  if (tags.some((c) => mine.has(c))) return true; // rule 1
  if (viewer?.kind === 'family' && photo.uploadedBy?.role === 'guardian' && photo.uploadedBy.ftag === viewer.ftag) return true; // rule 2 (P2)
  if (viewer?.kind === 'family' && (photo.uploadedBy?.role === 'coach' || photo.uploadedBy?.role === 'admin')) return true; // rule 3
  return false; // kids see their own tagged photos only; rule 4 is P2
}

/** Which profile block a visible photo belongs to for one child. */
export function blockOf(photo, childId, viewer) {
  if ((photo.tags || []).some((t) => t.state === 'confirmed' && t.childId === childId)) return 'tagged';
  if (viewer.kind === 'family' && photo.uploadedBy?.role === 'guardian' && photo.uploadedBy.ftag === viewer.ftag) return 'uploads';
  if (photo.uploadedBy?.role === 'coach' || photo.uploadedBy?.role === 'admin') return 'academy';
  return null;
}

/** 24 per page, newest first; "Older" / "Newer" by page number. No cursor-less infinite list exists. */
export function page(list, n) {
  const p = Math.max(0, Math.min(Number.parseInt(n, 10) || 0, 10_000));
  const sorted = [...list].sort((a, b) => (b.takenOn || '').localeCompare(a.takenOn || '') || b.createdAt.localeCompare(a.createdAt));
  const items = sorted.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE);
  return { items, page: p, newer: p > 0, older: (p + 1) * PAGE_SIZE < sorted.length, total: sorted.length };
}

// ---------------- finalize: JPEG with no EXIF / XMP / GPS ----------------
/**
 * Walks the JPEG markers in the first bytes. ok = a JPEG (SOI FFD8) whose header has no APP1 (Exif or XMP) and no "GPS"
 * marker text. reason = not_jpeg | exif | xmp | gps | truncated.
 */
export function checkJpegHead(buf) {
  const b = Buffer.from(buf || []);
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return { ok: false, reason: 'not_jpeg' };
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return { ok: false, reason: 'not_jpeg' };
    const marker = b[i + 1];
    if (marker === 0xda || marker === 0xd9) break; // start of scan / end: header done
    const len = b.readUInt16BE(i + 2);
    if (len < 2) return { ok: false, reason: 'not_jpeg' };
    const seg = b.subarray(i + 4, i + 2 + len);
    if (marker === 0xe1) {
      const s = seg.subarray(0, 40).toString('latin1');
      if (s.startsWith('Exif')) return { ok: false, reason: 'exif' };
      if (s.includes('ns.adobe.com/xap') || s.includes('http://ns.adobe.com')) return { ok: false, reason: 'xmp' };
      return { ok: false, reason: 'exif' }; // any other APP1 is refused too
    }
    if (seg.includes(Buffer.from('GPS', 'latin1')) && marker >= 0xe0 && marker <= 0xef) return { ok: false, reason: 'gps' };
    i += 2 + len;
  }
  return { ok: true };
}

// ---------------- the bell ----------------
/**
 * Bell items are stored per CHILD ({ id, type, childId, count, by, createdAt, readBy: { [ftag]: iso } }); a family's bell is
 * the items for its own children, so the server never needs a child -> family lookup. Items for the same child + type within
 * 30 minutes collapse into one (count adds up). Never names another child.
 */
export async function notifyChild(store, { type, childId, count, by, nowMs }) {
  const all = await store.list('notify');
  const recent = all.find((n) => n.type === type && n.childId === childId && n.by === by && nowMs - Date.parse(n.createdAt) < NOTIFY_BATCH_MS && !Object.keys(n.readBy || {}).length);
  if (recent) {
    recent.count += count;
    await store.put('notify', recent);
    return recent;
  }
  const item = { id: newId('nt'), type, childId, count, by, createdAt: new Date(nowMs).toISOString(), readBy: {} };
  await store.put('notify', item);
  return item;
}

export async function purgeNotifications(store, nowMs) {
  let n = 0;
  for (const it of await store.list('notify')) {
    if (nowMs - Date.parse(it.createdAt) > NOTIFY_KEEP_DAYS * DAY) {
      await store.del('notify', it.id);
      n++;
    }
  }
  return n;
}

export function notificationText(it, childName) {
  if (it.type === 'photos_added') return `${it.by || 'The studio'} added ${it.count} photo${it.count === 1 ? '' : 's'} of ${childName}`;
  return 'New photos were added';
}

/**
 * P1 orphan sweep: an upload that was never finalized (the browser closed, a PUT failed) is removed after ORPHAN_MS: both
 * renditions are deleted from the store and the record is marked deleted. Run opportunistically (at most every 10 minutes)
 * from the staff routes; idempotent. Returns how many were swept.
 */
export const ORPHAN_MS = 60 * 60_000;
export async function sweepOrphans(meta, photoStore, nowMs) {
  let n = 0;
  for (const p of await meta.list('photo')) {
    if (p.status !== 'uploading' || Date.parse(p.createdAt) > nowMs - ORPHAN_MS) continue;
    for (const k of Object.values(p.renditions || {})) await photoStore.del(k).catch(() => undefined);
    await meta.put('photo', { ...p, status: 'deleted', failed: 'orphan', deletedAt: new Date(nowMs).toISOString() });
    n++;
  }
  return n;
}
