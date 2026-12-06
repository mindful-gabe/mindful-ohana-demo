// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, loadSecureConfig } from '../../server/secure.mjs';
import { canOpenAdmin } from '../../server/adminAccess.mjs';
import { adminSidebarNestedEnabled } from '../../server/adminSidebarNested.mjs';
import { flagDefaultsOn } from '../../server/flagDefaults.mjs';
import { createAdminHandler } from '../functions/admin-app';

export { adminSidebarNestedEnabled };

// Local TEST-only default: Admin/Office left sidebar is ON in TEST and OFF in LIVE until reviewed.
export function adminSidebarEnabled(env: NodeJS.ProcessEnv, profile: string): boolean {
  const value = String(env.MIMA_ADMIN_SIDEBAR ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && flagDefaultsOn(env);
}

/**
 * Visibility rule for "Admin do today": same server-enforced rule as Admin/Office
 * (Gabe and Renee by default, or MIMA_ADMIN_PEOPLE when explicitly configured).
 */
export function canViewAdminDoToday(
  coach: { key: string; first?: string } | null | undefined,
  env: NodeJS.ProcessEnv = {},
): boolean {
  return canOpenAdmin(coach, env);
}

export function createAdminSidebarHandler({ env, store, fetchImpl = fetch, now = Date.now }: {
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
    if (url.pathname !== '/admin-api/admin-sidebar/status') return denied(404);
    if (req.method !== 'GET') return denied(405);
    if (url.search) return denied(400);
    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') return denied(403);
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);
    try {
      // The shared data-free access route rechecks all three sessions, revocations, and canOpenAdmin (Gabe/Renee).
      const accessUrl = new URL(req.url);
      accessUrl.pathname = '/admin-api/access';
      const access = await authorize(new Request(accessUrl, { method: 'GET', headers: req.headers }));
      if (!access.ok) return access;
      const body = await access.json() as { authorized: boolean; coaches?: { key: string; first: string }[] };
      if (!body.authorized) return denied(403);
      return json(200, {
        enabled: adminSidebarEnabled(env, cfg.profile),
        nestedEnabled: adminSidebarNestedEnabled(env, cfg.profile),
        canViewAdminDoToday: true,
      });
    } catch {
      return denied(503);
    }
  };
}
