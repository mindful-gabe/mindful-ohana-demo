// v1.14.28 (Gabe 22 Nov, item 1): the words and 429 bodies for the PIN lockout and the sign-in flood brake.
// v1.14.34 (item 7): the lockout says whether it is this device, this wifi (many devices) or everyone (a brake against attacks).
const waitText = (sec) => (sec > 60 ? `${Math.ceil(sec / 60)} minutes` : `${Math.max(1, Math.ceil(sec))} seconds`);
/** v1.14.28: what the app shows for a lockout (wrong PINs) vs the flood brake (too many requests, right or wrong). */
export const LOCKOUT_TEXT = Object.freeze({
  locked: (sec, scope = 'device') =>
    scope === 'wifi'
      ? `Too many wrong tries from this wifi. Wait ${waitText(sec)}, then try again.`
      : scope === 'coach'
        ? `Too many wrong tries for this coach. Wait ${waitText(sec)}, then try again.`
      : scope === 'pin'
        ? `Too many wrong PINs here. Wait ${waitText(sec)}, then try again.`
      : scope === 'all'
        ? `Sign-in is paused for everyone for ${waitText(sec)} (too many wrong tries). Then try again.`
        : `Too many wrong tries on this device. Wait ${waitText(sec)}, then try again.`,
  rate: 'Too many sign-ins from this wifi in one minute. Wait a minute, then try again.',
});
/** v1.14.28: 429 bodies say which it is, so the app shows the real wait instead of "15 minutes" for every 429. */
export const lockedBody = (ms, scope = 'device') => ({ error: 'too_many_requests', code: 'locked_out', scope, retryAfterSec: Math.ceil(ms / 1000), message: LOCKOUT_TEXT.locked(Math.ceil(ms / 1000), scope) });
export const rateBody = () => ({ error: 'too_many_requests', code: 'auth_rate', retryAfterSec: 60, message: LOCKOUT_TEXT.rate });
