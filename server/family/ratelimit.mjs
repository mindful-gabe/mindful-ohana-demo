// Small sliding-window limiter + lockout, per function instance (Netlify's rateLimit rule backs it up at the edge).
export function createLimiter({ now = () => Date.now() } = {}) {
  const hits = new Map();
  const locks = new Map();
  function prune(key, windowMs) {
    const t = now();
    const list = (hits.get(key) || []).filter((x) => t - x < windowMs);
    hits.set(key, list);
    return list;
  }
  return {
    /** true if allowed (and counts the hit). */
    hit(key, limit, windowMs) {
      const list = prune(key, windowMs);
      if (list.length >= limit) return false;
      list.push(now());
      return true;
    },
    count(key, windowMs) {
      return prune(key, windowMs).length;
    },
    lock(key, ms) {
      locks.set(key, now() + ms);
    },
    locked(key) {
      const until = locks.get(key);
      if (!until) return false;
      if (until <= now()) {
        locks.delete(key);
        return false;
      }
      return true;
    },
    reset(key) {
      hits.delete(key);
      locks.delete(key);
    },
  };
}

export const LIMITS = Object.freeze({
  otpStartPerPhone: { limit: 3, windowMs: 15 * 60_000 },
  otpStartPerIp: { limit: 10, windowMs: 60 * 60_000 },
  otpVerifyPerPhone: { limit: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 },
  googlePerIp: { limit: 20, windowMs: 60 * 60_000 },
  passwordLoginPerEmail: { limit: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 },
  passwordLoginPerIp: { limit: 30, windowMs: 15 * 60_000 },
  passwordResetPerEmail: { limit: 3, windowMs: 15 * 60_000 },
  passwordResetPerIp: { limit: 10, windowMs: 60 * 60_000 },
  passwordSetPerIp: { limit: 20, windowMs: 15 * 60_000 },
  requestsPerFamilyDay: { limit: 20, windowMs: 24 * 3600_000 },
  readsPerIp: { limit: 120, windowMs: 60_000 },
});
