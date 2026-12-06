import './platform/polyfills'; // v1.10.2: tiny API polyfills for old iPads (first, before anything runs)
import { render } from 'preact';
import { AppErrorBoundary } from './ui/ErrorBoundary';
import '@fontsource-variable/outfit';
import './styles/app.css';
import './styles/v175.css'; // v1.7.5: shared photo marks + attendance pop-up (after app.css)
import './styles/v190.css'; // v1.9.0: tenure chips, header swipe, review queue
import './styles/office.css'; // v1.9.0 (§34): Office mode for Renee
import './styles/promotions.css'; // v1.10.0: coach Promotions screen
import './styles/phone.css'; // v1.8.6: iPhone layout, phone-only media queries
import './styles/v1120.css'; // v1.12.0 (Gabe t266u): coach menu, tidy stack, card eye, Students' View parents, PIN pad (loaded last)
import './styles/v1130.css'; // v1.13.0 (Gabe t278u): clock-in / My hours / Office > Pay & hours
import './styles/t292.css'; // t292 (Gabe t292u + t293u): clickable type pills, More row, Suggest as…, Office suggestions (before the phone/iPad layout files)
import './styles/v114.css'; // v1.14 (Gabe t300u): review cards, roster card styles, phone footer (before the phone/iPad layout files)
import './styles/v1147.css'; // v1.14.7: end-of-day class evaluation
import './styles/v1149.css'; // v1.14.9 (Gabe): absent cards: the name strip under the photo is 50% darker too (after the card styles; the two layout files stay last)
import './styles/v11410.css'; // v1.14.10 (Gabe): crisp top on iPhone/iPad: an opaque band under the status bar (theme-color = page blue)
import './styles/v11411.css'; // v1.14.11 (Gabe): the roster header is an opaque sticky bar with the status-bar inset inside it (crisp in the installed iPhone app)
import './styles/clock-v2.css'; // coach clock v2 (before the phone/iPad layout files)
import './styles/v1128.css'; // v1.12.8 (Gabe t289u): iPhone home screen: 9 cards, compact scrolling header, sharp logo/bell (loaded last)
import './styles/v1130-ipad.css'; // v1.13.0 (Gabe t291u + t294u): iPad coach view, ratings, camera, one-row footer (loaded last)
import './styles/v11419.css'; // v1.14.19 design round 2 (Gemini's 1.14.18 pass): lock, chevron, legend dots, Office tabs one row, 44px targets (loaded last)
import './styles/v11460.css'; // v1.14.60: details window margin + red Close, quiet Mark completed, Purchase above history (loaded last)
import './styles/v11463.css'; // v1.14.63 (Gabe Nov 25-26): photo states on every date + centred ABSENT badge, cards and details (loaded last)
import './styles/v11470.css'; // v1.14.70 (Gabe 27 Nov): star menu on every student photo + Purchase options in it (loaded last)
import './styles/v114128.css'; // v1.14.128 (CALAHR 1.14.124 item f): bigger iPad text, share picker checkbox + pager (loaded last)
import { App } from './ui/App';
import './state/lockCleanup'; // Gemini review of v1.14.44 (1.1): lock / sign-out also ends Coach Mode, personal and Office sessions
import { applyStudioTheme } from './platform/theme';
import { installStaleChunkReload } from './lib/staleChunk';

installStaleChunkReload(); // Gabe 23 Nov 2026: a build file gone after a deploy -> reload once onto the new build
applyStudioTheme(); // platform phase 3: a non-MiMA studio's colors (MiMA: nothing changes)

render(<AppErrorBoundary><App /></AppErrorBoundary>, document.getElementById('app')!); // v1.14.81: never a blank page
