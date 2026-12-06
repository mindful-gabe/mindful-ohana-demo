// Weekly "new photos" email.
// Flag FAMILY_FLAG_PHOTO_DIGEST, OFF by default. Not wired to any schedule yet.
//   - Counts only: new academy photos the family may see + new photos of their own children. No images in the email, and
//     the only link opens the app, which needs sign-in. Never names another child.
//   - Guardians with an email only (never kids). Every email carries a signed per-guardian unsubscribe link.
//   - SAFETY: the first live send waits for Gabe's approval of the exact wording. runPhotoDigest() is a DRY RUN
//     (returns drafts, sends nothing) unless `wordingApproved` is true, and that is only set from
//     FAMILY_PHOTO_DIGEST_WORDING_APPROVED=1 in the server env, which nobody sets until Gabe says so in his own words.
import crypto from 'node:crypto';
import { canSee } from './photos.mjs';

export const DIGEST_DAYS = 7;
export const DIGEST_SUBJECT = 'New photos from Mindful Martial Arts';

/** The draft email wording (awaiting Gabe's approval). Counts are added on their own line. */
export function digestText({ firstName, academy, ofChildren, link, unsubscribe }) {
  const lines = [`Hi ${firstName || 'there'}, new photos have been added to your family page. Sign in to see them: ${link}.`];
  const bits = [];
  for (const c of ofChildren) if (c.count) bits.push(`${c.count} of ${c.firstName}`);
  if (academy) bits.push(`${academy} new academy photo${academy === 1 ? '' : 's'}`);
  if (bits.length) lines.push(`This week: ${bits.join(', ')}.`);
  lines.push(`You can turn these emails off any time from your settings, or here: ${unsubscribe}`);
  return lines.join('\n\n');
}

const b64 = (s) => Buffer.from(s).toString('base64url');
/** Signed, non-expiring unsubscribe token for one guardian (opaque: no record id in clear). */
export function unsubscribeToken(secret, guardianId) {
  const id = b64(guardianId);
  const sig = crypto.createHmac('sha256', secret).update(`photo-digest-unsub:${guardianId}`).digest('base64url').slice(0, 32);
  return `${id}.${sig}`;
}
export function readUnsubscribeToken(secret, token) {
  const m = /^([A-Za-z0-9_-]{4,40})\.([A-Za-z0-9_-]{32})$/.exec(String(token || ''));
  if (!m) return null;
  const gid = Buffer.from(m[1], 'base64url').toString();
  if (!/^rec[A-Za-z0-9]{14}$/.test(gid)) return null;
  const want = unsubscribeToken(secret, gid).split('.')[1];
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[2])) ? gid : null;
}

/**
 * Counts for one family since `sinceMs`, with the SAME visibility rule as the app (canSee). Own child = photos tagging that
 * child; academy = coach photos the family may see that do not tag their own children.
 */
export function familyCounts({ photos, childIds, children, sinceMs, ctx }) {
  const viewer = { kind: 'family', ftag: 'digest', childIds: new Set(childIds) };
  const fresh = photos.filter((p) => p.status === 'live' && Date.parse(p.finalizedAt || p.createdAt) >= sinceMs && canSee(viewer, p, ctx));
  const ofChildren = children.map((c) => ({ firstName: c.firstName, count: fresh.filter((p) => p.tags.some((t) => t.childId === c.id)).length }));
  const academy = fresh.filter((p) => p.uploadedBy?.role !== 'guardian' && !p.tags.some((t) => childIds.includes(t.childId))).length;
  return { academy, ofChildren, total: academy + ofChildren.reduce((n, c) => n + c.count, 0) };
}

/**
 * families: [{ guardians: [{ id, firstName, email }], children: [{ id, firstName }] }] (from the directory; kids never included).
 * Returns { sent, drafts, skipped }. Sends only when wordingApproved; otherwise drafts only.
 */
export async function runPhotoDigest({ cfg, meta, families, sender, ctx, nowMs, siteUrl, wordingApproved = false }) {
  if (!cfg.flags.photoDigest) return { sent: 0, drafts: [], skipped: 'flag_off' };
  const sinceMs = nowMs - DIGEST_DAYS * 86_400_000;
  const photos = await meta.list('photo');
  const off = new Set((await meta.list('digestOff')).map((x) => x.id));
  const drafts = [];
  let sent = 0;
  for (const fam of families) {
    const childIds = fam.children.map((c) => c.id);
    const counts = familyCounts({ photos, childIds, children: fam.children, sinceMs, ctx });
    if (!counts.total) continue;
    for (const g of fam.guardians) {
      if (!g.email || off.has(g.id)) continue;
      const msg = {
        to: g.email,
        subject: DIGEST_SUBJECT,
        text: digestText({ firstName: g.firstName, academy: counts.academy, ofChildren: counts.ofChildren, link: `${siteUrl}/family`, unsubscribe: `${siteUrl}/family-api/photos/digest/unsubscribe?t=${unsubscribeToken(cfg.secret, g.id)}` }),
      };
      drafts.push(msg);
      if (wordingApproved && sender) {
        const r = await sender.send(msg);
        if (r?.ok) sent++;
      }
    }
  }
  return { sent, drafts, skipped: wordingApproved ? null : 'wording_not_approved' };
}
