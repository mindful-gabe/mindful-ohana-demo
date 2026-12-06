// Platform reliability: the client error beacon. When something goes wrong on an iPad (roster load failed, saved copy
// shown, app exception, old Safari missing a feature), one tiny line goes to POST /api/beacon, which writes it to the
// Netlify function log. That is how we find out what happened on Gabe's older iPad without a screenshot.
//
// Privacy: only fixed codes, the app version, the screen name, online/offline, the Safari/iOS version and a short,
// scrubbed error text. No names, phones, emails, record ids, tokens or roster data. Rate-limited on the device (each
// code at most once per 5 minutes, 30 per page load) and on the server.
import { APP_VERSION } from '../config';
import { API_MODE } from '../api';

export type BeaconKind = 'roster_load_failed' | 'roster_cache_shown' | 'roster_empty_suspicious' | 'app_error' | 'unhandled_rejection' | 'compat' | 'queue_unconfirmed' | 'queue_superseded';

export interface BeaconEvent {
  v: 1;
  kind: BeaconKind;
  code: string;
  app: string;
  route: string;
  online: boolean;
  ua: string;
  msg?: string;
  /** Missing browser features (compat beacon only). */
  missing?: string[];
}

const PER_CODE_MS = 5 * 60_000;
const MAX_PER_LOAD = 30;
const lastSent = new Map<string, number>();
let sentCount = 0;
/** v1.14.52 (CALAHR round 4, item 1): after a 429 on the beacon itself, stay quiet for a minute (no 429 pile-up). */
let quietUntil = 0;

let enabled = API_MODE !== 'mock';
let endpoint = '/api/beacon';
let transport: ((url: string, body: string) => void) | null = null;
/** Events kept on the device (newest last), so Test tools / support can read them. */
export const recentBeacons: BeaconEvent[] = [];

/** Tests (and a future studio config) switch the beacon on/off or capture what is sent. */
export function configureBeacon(o: { enabled?: boolean; endpoint?: string; transport?: ((url: string, body: string) => void) | null }) {
  if (o.enabled !== undefined) enabled = o.enabled;
  if (o.endpoint) endpoint = o.endpoint;
  if (o.transport !== undefined) transport = o.transport;
}

export function resetBeacon() {
  lastSent.clear();
  sentCount = 0;
  quietUntil = 0;
  recentBeacons.length = 0;
}

/** Remove anything that could identify a person or a record. Keeps the shape of the error. */
export function scrub(text: unknown, max = 160): string {
  let s = String(text ?? '');
  s = s
    .replace(/\b(rec|tbl|fld|app|sel|viw|pat)[A-Za-z0-9]{14,}\b[.\w]*/g, '$1…')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, '[number]')
    .replace(/\b(Bearer|token|pin|secret|key)\b\s*[:=]?\s*\S+/gi, '$1 [hidden]')
    .replace(/https?:\/\/\S+/g, '[url]')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/** "iPad OS 15_7 Safari 15.6" style summary, no device ids. */
export function uaSummary(ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  const os = /OS (\d+[_.]\d+(?:[_.]\d+)?) like Mac OS X/.exec(ua)?.[1]?.replace(/_/g, '.');
  const ver = /Version\/(\d+(?:\.\d+)*)/.exec(ua)?.[1];
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && (navigator as Navigator).maxTouchPoints > 1);
  const parts = [ipad ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : 'other'];
  if (os) parts.push(`iOS ${os}`);
  if (ver) parts.push(`Safari ${ver}`);
  else if (/Chrome\/(\d+)/.test(ua)) parts.push(`Chrome ${/Chrome\/(\d+)/.exec(ua)![1]}`);
  return parts.join(' ');
}

let routeName: () => string = () => (typeof location === 'undefined' ? '' : location.pathname);
export function setBeaconRoute(fn: () => string) {
  routeName = fn;
}

export function beacon(kind: BeaconKind, code: string, extra: { msg?: unknown; missing?: string[] } = {}, now = Date.now()): BeaconEvent | null {
  const safeCode = String(code).replace(/[^A-Za-z0-9 _.:-]/g, '').slice(0, 60) || 'none';
  const key = `${kind}:${safeCode}`;
  if (now - (lastSent.get(key) ?? -Infinity) < PER_CODE_MS) return null;
  if (sentCount >= MAX_PER_LOAD) return null;
  if (now < quietUntil) return null;
  lastSent.set(key, now);
  sentCount++;
  const ev: BeaconEvent = {
    v: 1,
    kind,
    code: safeCode,
    app: APP_VERSION,
    route: scrub(routeName(), 40),
    online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    ua: uaSummary(),
  };
  if (extra.msg !== undefined) ev.msg = scrub(extra.msg);
  if (extra.missing?.length) ev.missing = extra.missing.slice(0, 20).map((m) => scrub(m, 30));
  recentBeacons.push(ev);
  if (recentBeacons.length > 50) recentBeacons.shift();
  if (enabled) send(JSON.stringify(ev));
  return ev;
}

function send(body: string) {
  try {
    if (transport) return transport(endpoint, body);
    if (typeof fetch === 'function') {
      // keepalive lets the line go out even while the page is closing (Safari 13+). Errors are ignored: a beacon must
      // never cause another error, a retry loop or a toast.
      void fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true, credentials: 'same-origin' })
        .then((r) => {
          if (r && r.status === 429) quietUntil = Date.now() + 60_000;
        })
        .catch(() => undefined);
      return;
    }
    const nav = typeof navigator === 'undefined' ? null : (navigator as Navigator & { sendBeacon?: (u: string, d: Blob) => boolean });
    nav?.sendBeacon?.(endpoint, new Blob([body], { type: 'application/json' }));
  } catch {
    /* never throw from the beacon */
  }
}

let installed = false;
/** Report uncaught errors and promise rejections (once per code per 5 minutes). */
export function installErrorBeacon() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (e: ErrorEvent) => {
    const err = e.error as Error | undefined;
    beacon('app_error', err?.name || 'Error', { msg: err?.message ?? e.message });
  });
  window.addEventListener('unhandledrejection', (e: PromiseRejectionEvent) => {
    const r = e.reason as { name?: string; message?: string } | undefined;
    // Network errors already show in the app (sync chip / banner); don't flood the log with them.
    if (r?.name === 'NetworkError') return;
    beacon('unhandled_rejection', r?.name || 'rejection', { msg: r?.message ?? r });
  });
}
