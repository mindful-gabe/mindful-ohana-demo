// v1.5.2-dev TEST hookup (only when built with VITE_API_MODE=test-proxy;).
// The attendance path goes to the local proxy (server/proxy.mjs), which talks ONLY to the
// MiMA TEST base: studio sign-in, the roster read (incl. absent_yes_no), and the
// present_yes_no / absent_yes_no write. Everything else (coach/admin PINs, time clock,
// Coach view details, notices) stays on the in-browser mock so the rest of the app still runs.
// Writes that would create records (add student, new student, photo upload) are refused.
// This file holds no credentials and no Airtable URLs.
import { ApiError, type PinRole, type ProxyApi } from '../contract';
import type { HttpProxyAdapter } from './httpAdapter';

/** Methods served by the TEST proxy. */
export const VIA_PROXY = ['auth:studio', 'getRoster', 'patchAttendance'] as const;
/** Methods refused in the TEST hookup (they would create records). */
export const REFUSED = ['addToRoster', 'createStudent', 'uploadPhoto', 'hideAttendance', 'changeStudent', 'addWalkIn', 'convertPlaceholder', 'setAttendanceDetail'] as const;

const refuse = () =>
  Promise.reject(new ApiError(501, 'not_in_test_hookup', 'Not available while testing against the TEST base (attendance only).'));

export function createTestHookupApi(mock: ProxyApi, http: HttpProxyAdapter): ProxyApi {
  const overrides: Record<string, unknown> = {
    mode: 'http',
    auth: (pin: string, role: PinRole) => (role === 'studio' ? http.auth(pin, role) : mock.auth(pin, role)),
    getRoster: (date: string) => http.getRoster(date),
    getSchedule: () => http.getSchedule(),
    patchAttendance: (id: string, patch: Parameters<ProxyApi['patchAttendance']>[1], coachToken?: string) => http.patchAttendance(id, patch, coachToken),
  };
  for (const k of REFUSED) overrides[k] = refuse;
  return new Proxy(mock as object, {
    get(target, key, receiver) {
      if (typeof key === 'string' && key in overrides) return overrides[key];
      const v = Reflect.get(target, key, receiver);
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  }) as ProxyApi;
}
