// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, loadSecureConfig } from '../../server/secure.mjs';
import { createAdminHandler } from '../functions/admin-app';

// Local exception to the global finished-feature defaults: decluttered Admin home is TEST-only by default.
export function adminDeclutterEnabled(env: NodeJS.ProcessEnv, profile: string): boolean {
  const value = String(env.MIMA_ADMIN_DECLUTTER ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}

export function createAdminDeclutterHandler({ env, store, fetchImpl = fetch, now = Date.now }: {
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
    if (url.pathname !== '/admin-api/admin-declutter/status') return denied(404);
    if (req.method !== 'GET') return denied(405);
    if (url.search) return denied(400);
    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') return denied(403);
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);
    try {
      // The shared data-free access route rechecks all three sessions and current coach settings.
      const accessUrl = new URL(req.url);
      accessUrl.pathname = '/admin-api/access';
      const access = await authorize(new Request(accessUrl, { method: 'GET', headers: req.headers }));
      if (!access.ok) return access;
      if (!(await access.json() as { authorized: boolean }).authorized) return denied(403);
      return json(200, { enabled: adminDeclutterEnabled(env, cfg.profile) });
    } catch {
      return denied(503);
    }
  };
}
