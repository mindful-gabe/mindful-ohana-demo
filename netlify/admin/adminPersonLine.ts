// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, loadSecureConfig } from '../../server/secure.mjs';
import { createAdminHandler } from '../functions/admin-app';

/**
 * Roster-style person rows (photo/initials, belt image, Member since) in Admin directories:
 * ON in TEST by default, OFF in LIVE (production) until reviewed.
 * Explicit 0/off/false disables; explicit 1/on/true enables (even when MIMA_FLAG_DEFAULTS=0).
 */
export function adminPersonLineEnabled(env: NodeJS.ProcessEnv, profile: string): boolean {
  const value = String(env.MIMA_ADMIN_PERSON_LINE ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}

/** Allowlisted HTTPS Airtable attachment host check (matches Enrollments-by-day). */
export function isAllowedPortraitUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw);
    if (
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      /^(v\d+\.airtableusercontent\.com|dl\.airtable\.com)$/.test(url.hostname)
    ) {
      return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extracts allowlisted HTTPS Airtable attachment photos from a Students record.
 * Keeps newest-last ordering so PhotoImg's newest-wins selection matches the roster.
 */
export function allowlistedPhotos(
  record: { id: string; fields?: Record<string, unknown> },
  photoField: string,
): { id: string; url: string }[] {
  const raw = record.fields?.[photoField];
  if (!Array.isArray(raw)) return [];
  const out: { id: string; url: string }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const att = item as {
      id?: unknown;
      url?: unknown;
      thumbnails?: { large?: { url?: unknown }; small?: { url?: unknown } };
    };
    const candidate = att.thumbnails?.large?.url ?? att.thumbnails?.small?.url ?? att.url;
    const url = isAllowedPortraitUrl(candidate) ?? isAllowedPortraitUrl(att.url);
    if (!url) continue;
    const id = typeof att.id === 'string' && att.id.trim() ? att.id.trim() : `${record.id}:${out.length}`;
    out.push({ id, url });
  }
  return out;
}

export function createAdminPersonLineHandler({ env, store, fetchImpl = fetch, now = Date.now }: {
  env: NodeJS.ProcessEnv;
  store: { get(key: string): Promise<unknown> };
  fetchImpl?: typeof fetch;
  now?: () => number;
}) {
  const cfg = loadSecureConfig(env);
  const authorize = createAdminHandler({ env, store, fetchImpl, now });
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
  const denied = (status: number) => json(status, { error: 'admin_request_failed' });
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (url.pathname !== '/admin-api/admin-person-line/status') return denied(404);
    if (req.method !== 'GET') return denied(405);
    if (url.search) return denied(400);
    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') return denied(403);
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);
    try {
      const accessUrl = new URL(req.url);
      accessUrl.pathname = '/admin-api/access';
      const access = await authorize(new Request(accessUrl, { method: 'GET', headers: req.headers }));
      if (!access.ok) return access;
      if (!(await access.json() as { authorized: boolean }).authorized) return denied(403);
      return json(200, { enabled: adminPersonLineEnabled(env, cfg.profile) });
    } catch {
      return denied(503);
    }
  };
}
