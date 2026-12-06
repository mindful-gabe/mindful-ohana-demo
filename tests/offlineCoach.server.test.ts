import { describe, expect, it } from 'vitest';
import { fixturePins } from './jobH.fixture';
import { verifyOfflineCoach } from '../src/lib/offlineCoachVerifier';
// @ts-expect-error Plain server module.
import { createSecureHandler, hashPin, loadSecureConfig, memoryStore, parsePinHash } from '../server/secure.mjs';
// @ts-expect-error Plain server module.
import { COACH_PINS_KEY } from '../server/coachPins.mjs';

const route = '/api/auth/offline-coaches';
const [studioPin, sharedPin, firstPin, nextPin, secondPin] = fixturePins(5);

async function setup(profile = 'test', flag?: string) {
  const firstHash: string = hashPin(firstPin);
  const cfg = loadSecureConfig({
    AIRTABLE_PROFILE: profile, MIMA_OFFLINE_COACH_PASSCODES: flag,
    AIRTABLE_PAT: 'patFAKEoffline.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48),
    MIMA_STUDIO_PIN_HASH: hashPin(studioPin), MIMA_COACH_PIN_HASH: hashPin(sharedPin),
  });
  const store = memoryStore();
  const first = { title: 'Coach', first: 'First', hash: firstHash };
  const second = { title: 'Coach', first: 'Second', hash: hashPin(secondPin) };
  await store.set(COACH_PINS_KEY, { coaches: { first, second } });
  const handler = createSecureHandler(cfg, { store, fetchImpl: async () => { throw new Error('Unexpected network call'); } });
  const post = (path: string, body: unknown) => handler(new Request(`https://offline.test${path}`, {
    method: 'POST', headers: { Origin: 'https://offline.test', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));
  const studio = () => post('/api/auth', { role: 'studio', pin: studioPin, remember: true });
  return { post, studio, store, first, second, firstHash };
}

describe('offline verifier provisioning', () => {
  it('requires studio proof and replaces the snapshot with the current active coaches', async () => {
    const { post, studio, store, first, second, firstHash } = await setup();
    expect((await post(route, {})).status).toBe(403);
    const direct = await post('/api/auth/coach', { coach: 'first', pin: firstPin, remember: true });
    expect(direct.status).toBe(200);
    expect((await post(route, { trust: (await direct.json()).trust })).status).toBe(403);

    const unlock = await studio();
    expect(unlock.status).toBe(200);
    const { trust } = await unlock.json();
    const response = await post(route, { trust });
    expect(response.headers.get('cache-control')).toBe('no-store');
    const { coaches } = await response.json();
    expect(coaches.map((coach: { key: string }) => coach.key)).toEqual(['first', 'second']);
    expect(coaches[0].verifier === parsePinHash(firstHash).dk.toString('base64url')).toBe(false);
    expect(await verifyOfflineCoach(firstPin, coaches[0])).toBe(true);
    expect(await verifyOfflineCoach(secondPin, coaches[0])).toBe(false);
    const secondDevice = await studio();
    const secondCopy = (await (await post(route, { trust: (await secondDevice.json()).trust })).json()).coaches[0];
    expect(secondCopy.verifier === coaches[0].verifier).toBe(false);

    await store.set(COACH_PINS_KEY, { coaches: { first: { ...first, hash: hashPin(nextPin) }, second: { ...second, disabled: true } } });
    const now = (await (await post(route, { trust })).json()).coaches;
    expect(now.map((coach: { key: string }) => coach.key)).toEqual(['first']);
    expect(await verifyOfflineCoach(firstPin, now[0])).toBe(false);
    expect(await verifyOfflineCoach(nextPin, now[0])).toBe(true);
    await store.set(COACH_PINS_KEY, { coaches: { first: { ...first, mustChange: true } } });
    expect((await (await post(route, { trust })).json()).coaches).toEqual([]);
  });

  it.each([['test', 'off'], ['production', 'on']])('keeps the endpoint closed for %s with flag %s', async (profile, flag) => {
    const { post } = await setup(profile, flag);
    expect((await post(route, {})).status).toBe(404);
  });

  it('unlocks and issues ordinary device trust if the durable studio proof write fails', async () => {
    const { post, studio, store } = await setup();
    const set = store.set.bind(store);
    const trustWrites: Array<{ strict: boolean; proof: boolean }> = [];
    store.set = async (key: string, value: { studioUnlocked?: boolean }, { strict = false } = {}) => {
      if (key.startsWith('trust:')) {
        trustWrites.push({ strict, proof: value.studioUnlocked === true });
        if (strict) throw new Error('Fixture Blobs outage');
      }
      await set(key, value);
    };

    const unlock = await studio();
    expect(unlock.status).toBe(200);
    const { trust, offlineCoachPasscodes } = await unlock.json();
    expect(offlineCoachPasscodes).toBe(true);
    expect(trustWrites).toEqual([{ strict: true, proof: true }, { strict: false, proof: false }]);
    expect((await post('/api/auth/trusted', { trust })).status).toBe(200);
    expect((await post(route, { trust })).status).toBe(403);
  });
});
