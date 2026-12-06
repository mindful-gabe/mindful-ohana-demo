// Mindful Ohana — First-run guardian welcome (FAMILY_FLAG_WELCOME, ON in TEST, OFF in LIVE).
// Tracks per-family welcome completion / dismissal / replay in Netlify Blobs ("mima-family-welcome", memory in dev/tests).
// Strictly privacy-minimized: keyed only by opaque HMAC family tag; stores zero PII, names, emails, phones, or Airtable IDs.
// Zero Airtable reads or writes; zero outbound sends (SMS/email).

export const WELCOME_PATH = '/family-api/welcome';
export const WELCOME_STEPS = Object.freeze(['keiki', 'tour', 'privacy']);
export const WELCOME_ACTIONS = Object.freeze(['step', 'complete', 'dismiss', 'replay']);
const WELCOME_VERSION = 1;
const WELCOME_LIMIT = Object.freeze({ limit: 30, windowMs: 15 * 60_000 });

const clone = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
const CAS_ATTEMPTS = 6;

/** A welcome state could not be read or saved. The route answers 503; it never reports an unsaved write as saved. */
export class WelcomeStorageError extends Error {
  constructor(message = 'welcome storage unavailable', options = undefined) {
    super(message, options);
    this.name = 'WelcomeStorageError';
  }
}

/**
 * Per-key FIFO queue: one update at a time per family key inside this process (pre-merge review, High: concurrent
 * step / complete / dismiss posts used to read-modify-write over each other). Cross-instance safety comes from the
 * Blobs store's conditional writes below.
 */
export function keyedQueue() {
  const tails = new Map();
  return function run(key, task) {
    const prev = tails.get(key) || Promise.resolve();
    const result = prev.then(task, task);
    const tail = result.then(() => {}, () => {});
    tails.set(key, tail);
    tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return result;
  };
}

/** In-memory store for dev and tests. update() is atomic per key. */
export function memoryWelcomeStore() {
  const map = new Map();
  const queue = keyedQueue();
  return {
    async get(key) {
      return clone(map.get(key) || null);
    },
    async put(key, value) {
      map.set(key, clone(value));
    },
    update(key, fn) {
      return queue(key, async () => {
        const next = fn(clone(map.get(key) || null));
        map.set(key, clone(next));
        return clone(next);
      });
    },
  };
}

/**
 * Netlify Blobs store ("mima-family-welcome"). Separate from Airtable; keys are opaque HMAC tags.
 * update() is a compare-and-swap: read the blob with its etag, apply the change, write only if the etag still matches
 * (onlyIfNew for a first write), and retry from a fresh read on a conflict. A second instance can't overwrite a newer
 * state; after CAS_ATTEMPTS conflicts it fails (503) rather than claiming the write.
 */
export function blobsWelcomeStore(getStore, gym = 'mima') {
  const store = getStore('mima-family-welcome');
  const k = (key) => `${gym}/w/${key}`;
  const queue = keyedQueue();
  async function read(key) {
    try {
      return await store.getWithMetadata(k(key), { type: 'json', consistency: 'strong' });
    } catch {
      // Strong reads need the uncached edge URL; without it use the default read (a stale etag just retries).
      return store.getWithMetadata(k(key), { type: 'json' });
    }
  }
  return {
    // Re-review (Medium): GET must see the latest saved state, or a fresh browser can be served the pending revision
    // from before another guardian's completion/dismissal. Always a strong read; if it fails (e.g. no uncached edge
    // URL) the route answers 503. Never a weaker read for GET.
    async get(key) {
      let value;
      try {
        value = await store.get(k(key), { type: 'json', consistency: 'strong' });
      } catch (e) {
        throw new WelcomeStorageError('welcome strong read failed', { cause: e });
      }
      return value || null;
    },
    async put(key, value) {
      await store.setJSON(k(key), value);
    },
    update(key, fn) {
      return queue(key, async () => {
        for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt++) {
          const got = await read(key);
          const next = fn(got?.data ?? null);
          const res = await store.setJSON(k(key), next, got?.etag ? { onlyIfMatch: got.etag } : { onlyIfNew: true });
          if (!res || res.modified !== false) return next;
        }
        throw new WelcomeStorageError('welcome write kept conflicting');
      });
    },
  };
}

/** Used when the Blobs store can't be set up on a deployed site: every read and write fails (503), nothing is faked. */
export function unavailableWelcomeStore() {
  const fail = async () => {
    throw new WelcomeStorageError();
  };
  return { get: fail, put: fail, update: fail };
}

/** A deployed Netlify function (production, deploy preview, branch deploy), not `netlify dev`, the local harness or tests. */
export function isDeployedNetlify(env = {}) {
  if (String(env.NETLIFY_DEV ?? '') === 'true' || env.MIMA_LOCAL_HARNESS === '1') return false;
  const context = String(env.CONTEXT ?? '');
  return !!(env.NETLIFY || env.SITE_ID || env.DEPLOY_ID || (context && context !== 'dev'));
}

/**
 * Pre-merge review: process memory is only an acceptable welcome store for local development and tests. On a deployed
 * site a memory store would acknowledge a dismissal that another instance or a cold start forgets, so a Blobs setup
 * failure there gives the unavailable store (the client sees 503) instead.
 */
export function welcomeStoreFor(env, getStore, gym = 'mima', log = () => {}) {
  try {
    return blobsWelcomeStore(getStore, gym);
  } catch {
    if (isDeployedNetlify(env)) {
      log('welcome store unavailable: Blobs setup failed on a deployed site');
      return unavailableWelcomeStore();
    }
    return memoryWelcomeStore();
  }
}

/** Normalize stored welcome state into the strictly PII-free public payload. */
export function normalizeWelcomeState(raw) {
  const status = raw && (raw.status === 'completed' || raw.status === 'dismissed') ? raw.status : 'pending';
  const seenSet = new Set(Array.isArray(raw?.stepsSeen) ? raw.stepsSeen.filter((s) => WELCOME_STEPS.includes(s)) : []);
  const stepsSeen = WELCOME_STEPS.filter((s) => seenSet.has(s));
  const replayCount = Number.isInteger(raw?.replayCount) && raw.replayCount > 0 ? Math.min(raw.replayCount, 999) : 0;
  // rev: bumped on every saved update, so the client can ignore a reply older than the state it already shows.
  const rev = Number.isInteger(raw?.rev) && raw.rev > 0 ? raw.rev : 0;
  return {
    version: WELCOME_VERSION,
    rev,
    status,
    completedAt: typeof raw?.completedAt === 'string' ? raw.completedAt : null,
    dismissedAt: typeof raw?.dismissedAt === 'string' ? raw.dismissedAt : null,
    stepsSeen,
    replayCount,
  };
}

/** Pure state transition for POST /family-api/welcome. Never downgrades completed/dismissed back to pending. */
export function applyWelcomeAction(current, { action, step }, nowIso) {
  const next = normalizeWelcomeState(current);
  const seen = new Set(next.stepsSeen);
  if (step && WELCOME_STEPS.includes(step)) seen.add(step);

  if (action === 'step') {
    next.stepsSeen = WELCOME_STEPS.filter((s) => seen.has(s));
    return next;
  }
  if (action === 'complete') {
    if (!seen.size) for (const s of WELCOME_STEPS) seen.add(s);
    next.stepsSeen = WELCOME_STEPS.filter((s) => seen.has(s));
    next.status = 'completed';
    if (!next.completedAt) next.completedAt = nowIso;
    return next;
  }
  if (action === 'dismiss') {
    next.stepsSeen = WELCOME_STEPS.filter((s) => seen.has(s));
    if (next.status === 'pending') {
      next.status = 'dismissed';
      next.dismissedAt = nowIso;
    }
    return next;
  }
  if (action === 'replay') {
    next.stepsSeen = WELCOME_STEPS.filter((s) => seen.has(s));
    next.replayCount = Math.min(next.replayCount + 1, 999);
    return next;
  }
  return next;
}

/** One atomic update: the store's own update() when it has one, else get/put inside a per-key queue. */
function atomicUpdate(store, queue, key, fn) {
  if (typeof store.update === 'function') return store.update(key, fn);
  return queue(key, async () => {
    const next = fn(await store.get(key));
    await store.put(key, next);
    return next;
  });
}

export function createWelcomeRoutes({ cfg, store, limiter, now, tag, json, err, body, familySession, log = () => {} }) {
  const queue = keyedQueue();
  const unavailable = (methodRoute, ftag, e) => {
    log(`${methodRoute} 503 welcome_storage ${e && e.name ? e.name : 'error'} f=${ftag}`);
    return err(503, 'storage_unavailable', "Couldn't save that right now. Please try again in a moment.");
  };
  return async function route(methodRoute, req, path) {
    if (path !== WELCOME_PATH) return null;
    if (!cfg.flags.welcome) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');

    if (req.method !== 'GET' && req.method !== 'POST') {
      return err(405, 'method_not_allowed', 'Only GET and POST are allowed here.');
    }

    const s = familySession(req);
    if (!s) return err(401, 'signed_out', 'Please sign in.');

    const ftag = tag(s.fam);
    const key = tag(`welcome:${s.fam}`);

    if (req.method === 'GET') {
      let state;
      try {
        state = normalizeWelcomeState(await store.get(key));
      } catch (e) {
        return unavailable(methodRoute, ftag, e);
      }
      log(`${methodRoute} 200 status=${state.status} f=${ftag}`);
      return json(200, state);
    }

    // POST /family-api/welcome
    if (limiter && !limiter.hit(`w:${ftag}`, WELCOME_LIMIT.limit, WELCOME_LIMIT.windowMs)) {
      return err(429, 'slow_down', 'Too many updates. Please wait a few minutes.');
    }
    const b = await body(req, 512);
    const keys = Object.keys(b);
    if (keys.some((k) => k !== 'action' && k !== 'step')) {
      return err(400, 'bad_payload', 'Only action and step are accepted.');
    }
    const action = typeof b.action === 'string' ? b.action.trim() : '';
    if (!WELCOME_ACTIONS.includes(action)) {
      return err(400, 'bad_action', 'Invalid welcome action.');
    }
    let step;
    if (b.step !== undefined) {
      if (typeof b.step !== 'string' || !WELCOME_STEPS.includes(b.step)) {
        return err(400, 'bad_step', 'Invalid welcome step.');
      }
      step = b.step;
    } else if (action === 'step') {
      return err(400, 'bad_step', 'A valid step is required.');
    }

    // Atomic per family (pre-merge review, High): the action is applied to the latest saved state, so a late step can't
    // overwrite a completion or dismissal (applyWelcomeAction never downgrades them) and no step or replay is lost.
    const at = new Date(now()).toISOString();
    let next;
    try {
      next = await atomicUpdate(store, queue, key, (current) => ({
        ...applyWelcomeAction(current, { action, step }, at),
        rev: normalizeWelcomeState(current).rev + 1,
      }));
    } catch (e) {
      return unavailable(methodRoute, ftag, e);
    }
    log(`${methodRoute} 200 action=${action} status=${next.status} f=${ftag}`);
    return json(200, next);
  };
}
