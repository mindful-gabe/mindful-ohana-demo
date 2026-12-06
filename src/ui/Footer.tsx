import { useEffect, useRef } from 'preact/hooks';
import { APP_VERSION } from '../config';
import { API_MODE, TEST_MODE } from '../api';
import { testToolsOpen } from '../state/store';
import { UpdatePrompt } from './UpdateBanner';
import { rosterMode } from '../state/rosterMode';
import { loadState, route } from '../state/store';
import { CompleteBar } from './Tabs';
import { LockedDock } from './Header';
import { LeftBehindButton } from './LostFound';
import { appEnvironment, ensureEnvironmentLoaded } from '../state/environment';

/** v1.10.4: TEST (orange) / LIVE (green) badge from the server's profile + base (GET /api/health), never the hostname. */
export function EnvBadge() {
  ensureEnvironmentLoaded();
  const e = appEnvironment.value;
  if (!e) return null;
  const text = e === 'live' ? 'LIVE' : e === 'test' ? 'TEST' : 'ENV ?';
  const title = e === 'live' ? 'LIVE: real attendance (live Airtable base)' : e === 'test' ? 'TEST: MiMA TEST copy of Airtable, not real attendance' : 'Could not confirm TEST or LIVE';
  return (
    <span class={`env-badge env-badge--${e}`} role="status" aria-label={title} title={title}>
      {text}
    </span>
  );
}

/** TEST MODE strip + the legend from the mockups. */
export function Footer() {
  // v1.14.17 (design review): publish the footer's real height (with the safe area) as --footer-live-h, so the roster's
  // bottom padding and the end-of-day banner always clear it, however the footer wraps.
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const set = () => document.documentElement.style.setProperty('--footer-live-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty('--footer-live-h');
    };
  }, []);
  return (
    <footer class="footer" ref={ref}>
      <div class="footer__start">
        {TEST_MODE ? (
          <button class="testmode" onClick={() => (testToolsOpen.value = true)} aria-label="TEST MODE. Open test tools.">
            TEST MODE — not writing to live roster{' '}
            <span class="testmode__sub">· {API_MODE === 'test-proxy' ? 'TEST base via proxy' : 'mock data'} · v{APP_VERSION} · tap for test tools</span>
          </button>
        ) : (
          <span class="footer__env">
            <EnvBadge />
            <span class="footer__version">v{APP_VERSION}</span>
            {/* v1.14: "Tap to update" right next to the LIVE badge */}
            <UpdatePrompt variant="footer" />
          </span>
        )}
        {TEST_MODE && <UpdatePrompt variant="footer" />}
        {route.value.name === 'roster' && loadState.value === 'ready' && <LockedDock variant="footer" />}
      </div>
      {/* v1.8.5 (Gabe, 17 Nov 4:38 PM HST): "Mark attendance completed" lives in this footer bar (shorter), so the
          separate strip above it is gone and the cards get that height. */}
      {route.value.name === 'roster' && loadState.value === 'ready' && <LeftBehindButton />}
      {route.value.name === 'roster' && loadState.value === 'ready' && <CompleteBar />}
      {rosterMode.value === 'locked' && route.value.name === 'roster' ? null : (
        // v1.14.19 (design round 2): the key is filled dots (not squares that read as checkboxes); it is a key, not controls.
        <div class="legend" aria-hidden="true">
          <span>
            <i class="on" /> Present (tap photo)
          </span>
          <span>
            <i class="absent" /> Absent (tap again)
          </span>
          <span>
            <i /> Not yet marked
          </span>
        </div>
      )}
    </footer>
  );
}
