import { activeRoster, classes, loadMessage, loadRoster, loadState, rosterSlow, selectedMode } from '../state/store';
import { formatShortDay } from '../domain/dates';
import { selectedDate } from '../state/store';
import { Header } from './Header';
import { NoticeRow } from './Notice';
import { StaleBanner } from './StaleBanner';
import { AuditLogSheet } from './AuditLogSheet';
import { StudentCard } from './StudentCard';
import { TabsRow } from './Tabs';
import { PastEditBanner } from './PastEditBanner';
import { rosterMode } from '../state/rosterMode';

export function RosterScreen() {
  const list = activeRoster.value;
  return (
    <div class="app">
      <Header />
      <TabsRow />
      <PastEditBanner />
      <NoticeRow />
      {/* v1.14: the update prompt is the footer's "Tap to update" next to the LIVE badge (one place). */}
      <StaleBanner />
      <AuditLogSheet />
      {/* v1.14.43 (CALAHR 23 Nov G): a small inline spinner under the header and tabs (they stay on screen) */}
      {/* v1.14.81 (CALAHR item 3): 'idle' (before the first read starts) shows the same spinner, never an empty screen; after 8 s
          it says so and offers Try again instead of spinning forever. */}
      {(loadState.value === 'loading' || loadState.value === 'idle') && (
        <div class="loading loading--inline" role="status" data-testid="roster-loading">
          <span class="pin-spinner" aria-hidden="true" /> {rosterSlow.value ? 'Still loading the roster. The server is slow right now.' : 'Loading the roster…'}
          {rosterSlow.value && (
            <button type="button" class="btn btn--dark btn--sm roster-retry" data-testid="roster-retry" onClick={() => void loadRoster()}>
              Try again
            </button>
          )}
        </div>
      )}
      {loadState.value === 'error' && (
        <div class="loading">
          <div style={{ textAlign: 'center' }}>
            <p>{loadMessage.value}</p>
            <button class="btn btn--dark" onClick={() => loadRoster()}>
              Try again
            </button>
          </div>
        </div>
      )}
      {loadState.value === 'ready' && (
        <main class={`roster ${rosterMode.value === 'locked' ? 'roster--locked' : ''} ${rosterMode.value ? `roster--mode-${rosterMode.value} roster--docked` : ''}`}>
          {classes.value.length === 0 && (
            <div class="roster__empty">No classes on {formatShortDay(selectedDate.value)}.</div>
          )}
          {selectedMode.value === 'future' && classes.value.length > 0 && (
            <div class="planned-note">Planned roster for {formatShortDay(selectedDate.value)}. A coach can change a mark (it asks first).</div>
          )}
          <section class="grid" aria-label="Roster">
            {list.map((r) => (
              <StudentCard key={r.id} row={r} />
            ))}
          </section>
        </main>
      )}
      {/* v1.13.0 (t294u): the locked label + Coach unlock moved into the footer row (Footer -> LockedDock variant footer). */}
    </div>
  );
}
