// 09:55 UTC = 11:55 PM HST, including while the iPad is closed.
import { getStore } from '@netlify/blobs';
import { createAirtableClient } from '../../server/airtable.mjs';
import { loadSecureConfig, parsePinHash, verifyPin } from '../../server/secure.mjs';
import { effectivePins } from '../../server/adminPins.mjs';
import { effectiveCoaches } from '../../server/coachPins.mjs';
import { createClosureRoutes } from '../../server/closures.mjs';
import { createClockRuntime } from '../../server/clockRuntime.mjs';
export async function runClockNightly(env, { store, client, now = () => Date.now(), fetchImpl = globalThis.fetch } = {}) {
  const cfg = loadSecureConfig(env);
  if (!cfg.clockV2 || !cfg.payrollClock) return;
  const s = store || (() => {
    const blobs = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
    // Payroll must fail closed if durable storage fails. Never claim a memory-only close succeeded.
    return { get: (k) => blobs.get(k, { type: 'json' }), set: (k, v) => blobs.setJSON(k, v) };
  })();
  const closures = createClosureRoutes(cfg, { fetchImpl, now, url: cfg.closuresIcs });
  const { payroll } = createClockRuntime(cfg, { store: s, client: client || createAirtableClient(cfg), closures, now, verifyPin, parsePinHash, effectivePins, effectiveCoaches });
  await payroll.endOfNight();
}
export default async function coachClockNightly() {
  const env = { ...process.env, ...(typeof Netlify !== 'undefined' ? Netlify.env.toObject() : {}) };
  try { await runClockNightly(env); }
  catch { return new Response(null, { status: 500 }); } // no secrets or upstream payloads in logs
  return new Response(null, { status: 204 });
}
export const config = { schedule: '55 9 * * *' };
