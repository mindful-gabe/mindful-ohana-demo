import crypto from 'node:crypto';
import { effectiveCoaches } from './coachPins.mjs';
import { PROFILES } from './config.mjs';
import { flagOn } from './flagDefaults.mjs';

export const OFFLINE_COACH_PATH = '/api/auth/offline-coaches';

export function offlineCoachPasscodesEnabled(env, profile, baseId) {
  return profile === 'test' && baseId === PROFILES.test.baseId && flagOn(env, 'MIMA_OFFLINE_COACH_PASSCODES');
}

export async function offlineCoachVerifiers(cfg, store, parsePinHash, deviceId) {
  const { list, pins } = await effectiveCoaches(cfg, store, parsePinHash, { strict: true });
  return {
    coaches: list.filter(({ key, mustChange }) => !mustChange && pins[key]).map(({ key, first, title }) => {
      const { N, r, p, salt, dk } = pins[key];
      // Give the device a distinct verifier. The online credential digest stays on the server.
      const deviceSalt = crypto.createHmac('sha256', cfg.secret)
        .update(JSON.stringify(['offline-coach-v1', cfg.gymId, deviceId, key])).digest();
      const verifier = crypto.createHmac('sha256', deviceSalt).update(dk).digest('base64url');
      return { key, first, title, N, r, p, length: dk.length, salt: salt.toString('base64url'), deviceSalt: deviceSalt.toString('base64url'), verifier };
    }),
  };
}
