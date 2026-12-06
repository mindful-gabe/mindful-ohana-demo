// v1.12.x (Gabe t267u, 18 Nov 2026 5:16 PM HST): "there should be something that you can press to just give immediate
// feedback on the app from within the app." A coach signs in with their PERSONAL PIN, writes the feedback and can attach a
// screenshot (from Photos). Each item is stored server-side (Netlify Blobs) with the coach, time, screen and app version,
// tagged from_head_coach when it's the head coach's PIN.
// The bot reads it with GET /api/feedback/export and the header X-Mima-Feedback-Secret = MIMA_FEEDBACK_READ_SECRET (server
// env only; never sent to the browser). Without that env var the export route is off (404).
import crypto from 'node:crypto';

export const FEEDBACK_INDEX_KEY = 'feedback-index-v1';
export const FEEDBACK_MAX = 1000;
export const FEEDBACK_TEXT_MAX = 4000;
/** Screenshot: a JPEG/PNG data URL from the iPad, after the app shrinks it. */
export const FEEDBACK_SHOT_MAX = 700_000;
const SHOT_RE = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/;

export function feedbackSecretOk(given, secret) {
  if (!secret || typeof given !== 'string' || !given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Validates a POST body. Returns { ok, item } or { ok:false, error }. */
export function feedbackFromBody(body) {
  const allowed = ['text', 'screen', 'appVersion', 'screenshot', 'requestId', 'kind'];
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => !allowed.includes(k))) return { ok: false, error: 'bad_request' };
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text || text.length > FEEDBACK_TEXT_MAX) return { ok: false, error: 'bad_text' };
  const screen = typeof body.screen === 'string' ? body.screen.slice(0, 120) : null;
  const appVersion = typeof body.appVersion === 'string' && /^[0-9A-Za-z.+-]{1,24}$/.test(body.appVersion) ? body.appVersion : null;
  const kind = ['bug', 'idea', 'other'].includes(body.kind) ? body.kind : 'other';
  const requestId = typeof body.requestId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(body.requestId) ? body.requestId : null;
  if (!requestId) return { ok: false, error: 'bad_request' };
  let screenshot = null;
  if (body.screenshot != null && body.screenshot !== '') {
    if (typeof body.screenshot !== 'string' || body.screenshot.length > FEEDBACK_SHOT_MAX || !SHOT_RE.test(body.screenshot)) return { ok: false, error: 'bad_screenshot' };
    screenshot = body.screenshot;
  }
  return { ok: true, item: { text, screen, appVersion, kind, requestId, screenshot } };
}

export function createFeedbackRoutes(cfg, { store, now }) {
  async function index() {
    const v = await store.get(FEEDBACK_INDEX_KEY).catch(() => null);
    return Array.isArray(v) ? v : [];
  }
  /** coach = { key, label, title, head } from the personal-PIN session. */
  async function add(item, coach) {
    const dup = await store.get(`feedback-req:${item.requestId}`).catch(() => null);
    if (dup && dup.id) return { status: 200, body: { ok: true, id: dup.id, duplicate: true } };
    const id = `fb_${new Date(now()).toISOString().slice(0, 10).replace(/-/g, '')}_${crypto.randomBytes(6).toString('hex')}`;
    const entry = {
      id,
      at: new Date(now()).toISOString(),
      coach: coach.key,
      coachLabel: coach.label,
      from_head_coach: !!coach.head,
      // v1.14: the head coach's own feedback goes straight to the build queue; everyone else's to review.
      queue: coach.head ? 'build' : 'review',
      kind: item.kind,
      screen: item.screen,
      appVersion: item.appVersion,
      text: item.text,
      hasScreenshot: !!item.screenshot,
      site: cfg.isTestBase ? 'test' : 'live',
    };
    if (item.screenshot) await store.set(`feedback-shot:${id}`, { dataUrl: item.screenshot });
    await store.set(`feedback:${id}`, entry);
    const idx = await index();
    idx.push({ id, at: entry.at });
    await store.set(FEEDBACK_INDEX_KEY, idx.slice(-FEEDBACK_MAX));
    await store.set(`feedback-req:${item.requestId}`, { id });
    return { status: 201, body: { ok: true, id, queue: entry.queue } };
  }
  /** Bot export: items since an ISO time (default: all kept), newest last. Screenshots only with ?shots=1. */
  async function exportSince(sinceIso, withShots) {
    const since = sinceIso ? Date.parse(sinceIso) : 0;
    const idx = (await index()).filter((x) => Date.parse(x.at) > (Number.isFinite(since) ? since : 0));
    const items = [];
    for (const x of idx.slice(-200)) {
      const e = await store.get(`feedback:${x.id}`).catch(() => null);
      if (!e) continue;
      if (withShots && e.hasScreenshot) {
        const s = await store.get(`feedback-shot:${x.id}`).catch(() => null);
        items.push({ ...e, screenshot: s?.dataUrl ?? null });
      } else items.push(e);
    }
    return { items, count: items.length, now: new Date(now()).toISOString() };
  }
  /** The coach's own recent items (the sheet shows "sent" history; no other coach's text). */
  async function mine(coachKey) {
    const idx = (await index()).slice(-100);
    const out = [];
    for (const x of idx) {
      const e = await store.get(`feedback:${x.id}`).catch(() => null);
      if (e && e.coach === coachKey) out.push({ id: e.id, at: e.at, kind: e.kind, text: e.text, screen: e.screen, queue: e.queue ?? null, replies: Array.isArray(e.replies) ? e.replies : [] });
    }
    return out.slice(-10).reverse();
  }
  /**
   * v1.14.1: the bot answers one feedback item. Only the coach who sent it sees the reply
   * (mine()). Plain text, at most 1000 characters, at most 10 replies per item. Returns null when the item doesn't exist.
   */
  async function reply(id, text, by) {
    if (typeof id !== 'string' || !/^fb_\d{8}_[a-f0-9]{12}$/.test(id)) return null;
    const e = await store.get(`feedback:${id}`).catch(() => null);
    if (!e) return null;
    const replies = Array.isArray(e.replies) ? e.replies : [];
    if (replies.length >= 10) return { ok: false, error: 'too_many' };
    const r = { at: new Date(now()).toISOString(), text, by };
    await store.set(`feedback:${id}`, { ...e, replies: [...replies, r] });
    return { ok: true, reply: r };
  }
  return { add, exportSince, mine, reply };
}
