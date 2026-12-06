import type { ApiError } from './contract';

/**
 * v1.14.27 (Gabe 22 Nov, item 1): the real reason for a 429. The server says whether it is the lockout (wrong PINs only:
 * 5 in 5 minutes -> 2 minutes) or the per-wifi flood brake, and how long to wait. Never a made-up "15 minutes".
 */
export function lockoutMessage(e: ApiError): string {
  if ((e.code === 'locked_out' || e.code === 'auth_rate') && e.message && /^(Too many|Sign-in is paused)/.test(e.message)) return e.message;
  return 'Too many tries. Wait a couple of minutes, then try again.';
}
