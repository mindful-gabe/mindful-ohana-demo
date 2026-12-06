// v1.14.13 (Gabe: "tired of entering codes"): where a device keeps its trust tokens (device trust: studio passcode once ever;
// coach trust: the phone remembers its coach). localStorage AND IndexedDB, so a token survives app restarts and updates even
// if one of the two is cleared. No imports from the app state (store.ts and review.ts both use this).
import { get, set } from 'idb-keyval';
import { ACTIVE_GYM_ID } from '../config/gymConfig';

export type TrustKind = 'device' | 'coach';
const trustKey = (k: TrustKind) => `auth:${ACTIVE_GYM_ID}:trust-${k}`;
const lsGet = (k: string) => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(k);
  } catch {
    return null;
  }
};
export async function readTrust(kind: TrustKind): Promise<string | null> {
  const k = trustKey(kind);
  const ls = lsGet(k);
  if (ls) return ls;
  const v = await get<string>(k).catch(() => undefined);
  return typeof v === 'string' && v ? v : null;
}
export async function saveTrust(kind: TrustKind, token: string): Promise<void> {
  const k = trustKey(kind);
  try {
    localStorage.setItem(k, token);
  } catch {
    /* private mode: IndexedDB below */
  }
  await set(k, token).catch(() => undefined);
}
export async function clearTrust(kind?: TrustKind): Promise<void> {
  for (const k of kind ? [kind] : (['device', 'coach'] as TrustKind[])) {
    try {
      localStorage.removeItem(trustKey(k));
    } catch {
      /* ignore */
    }
    await set(trustKey(k), null).catch(() => undefined);
  }
}
