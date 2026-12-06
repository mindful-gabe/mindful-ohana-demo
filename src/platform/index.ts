// Platform layer (reliability + multi-studio). startPlatform() is called once from startApp() in src/state/store.ts.
import { beacon, installErrorBeacon, setBeaconRoute } from './beacon';
import { checkCompat, type CompatReport } from './compat';

let started = false;
export let compatReport: CompatReport | null = null;

export function startPlatform(opts: { routeName?: () => string } = {}) {
  if (started) return;
  started = true;
  if (opts.routeName) setBeaconRoute(opts.routeName);
  installErrorBeacon();
  try {
    compatReport = checkCompat();
    // One line per page load when an older Safari is missing something (that is how we learn what Gabe's older iPad
    // lacks). A current iPad sends nothing.
    if (!compatReport.ok || compatReport.degraded.length) {
      beacon('compat', compatReport.ok ? 'degraded' : 'missing', { missing: [...compatReport.missing, ...compatReport.degraded] });
    }
  } catch {
    /* never block start-up */
  }
}

export { rosterFreshness, rosterRetry } from './rosterHealth';
