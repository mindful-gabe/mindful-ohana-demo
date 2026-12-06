import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import { plural } from './plural';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { filterFeatureFlags, flagGroups, type FlagsFilter, type FlagState } from './featureFlagsViewTypes';
import { useFeatureFlagsView } from './useFeatureFlagsView';
import './feature-flags-view.css';

export function FeatureFlagsView({ session, onUnauthorized }: { session: AdminSession; onUnauthorized: () => void }) {
  const report = useFeatureFlagsView(session, onUnauthorized);
  const [filter, setFilter] = useState<FlagsFilter>('all');
  const [search, setSearch] = useState('');
  if (report.enabled === false) return null;
  const data = report.enabled === true ? report.data : undefined;
  const rows = data ? filterFeatureFlags(data, filter, search) : [];
  const missing = data?.notInRegistry.filter((name) => name.toLowerCase().includes(search.trim().toLowerCase())) ?? [];
  return <section class="mima-admin-flags-view" aria-labelledby="admin-flags-view-heading">
    <div class="mima-admin-section-heading">
      <h2 id="admin-flags-view-heading">Feature flags</h2>
      <button type="button" onClick={report.refresh}>Refresh</button>
    </div>
    {report.failed && <AdminReadError label="feature flags" status={report.errorStatus} onRetry={report.refresh} />}
    {!data ? !report.failed && <AdminLoading label="feature flags" /> : <>
      <p>Current site: <strong>{data.currentSite}</strong>. Read only. ON and OFF describe feature gates;
        a feature can still need permissions or setup before it can be used.</p>
      <p>The other site is not computed here. Unknown values are never counted as OFF or as a difference.
        A source of “not computed” means the reason cannot be established from the available settings.</p>
      <div class="mima-admin-flags-view-filters">
        <label>Find a flag by name<input type="search" aria-label="Find a flag by name" value={search}
          placeholder="MIMA_…" onInput={(event) => setSearch(event.currentTarget.value)} /></label>
        <label>Show<select aria-label="Show" value={filter} onChange={(event) => setFilter(event.currentTarget.value as FlagsFilter)}>
          <option value="all">All</option><option value="on">On</option><option value="off">Off</option>
          <option value="different">Different between TEST and LIVE</option>
        </select></label>
      </div>
      <p>On and Off filter the current site ({data.currentSite}). Differences require known values on both sites.</p>
      <p role="status">{rows.length} of {data.flags.length} {plural(data.flags.length, 'flag')} shown.</p>
      {!rows.length && <p class="mima-admin-empty">No flags match these filters.</p>}
      {flagGroups.map((group) => {
        const grouped = rows.filter((row) => row.group === group);
        return grouped.length > 0 && <section key={group} aria-label={`${group} flags`}>
          <h3>{group}</h3>
          <ul class="mima-admin-flags-view-list">{grouped.map((row) => <li class="mima-admin-panel" key={row.name}>
            <h4>{row.label}</h4><code>{row.name}</code>
            <dl class="mima-admin-flags-view-sites">
              <SiteState site="TEST" state={row.TEST} current={data.currentSite === 'TEST'} />
              <SiteState site="LIVE" state={row.LIVE} current={data.currentSite === 'LIVE'} />
            </dl>
          </li>)}</ul>
        </section>;
      })}
      <section aria-labelledby="admin-flags-unregistered-heading">
        <h3 id="admin-flags-unregistered-heading">Not in registry</h3>
        <p>Names found in server code, including configuration names and comments. Values and ON/OFF states are not inspected.
          Search applies to this list; the state filter applies only to registered flags.</p>
        {missing.length ? <ul class="mima-admin-flags-view-unregistered">{missing.map((name) => <li key={name}><code>{name}</code></li>)}</ul>
          : <p>No unregistered names match this search.</p>}
      </section>
    </>}
  </section>;
}

function SiteState({ site, state, current }: { site: string; state: FlagState; current: boolean }) {
  return <div><dt>{site}{current && ' · Current site'}</dt><dd>
    <strong class="mima-admin-chip" data-enabled={state.enabled === null ? undefined : state.enabled}>
      {state.enabled === null ? 'Not computed' : state.enabled ? 'ON' : 'OFF'}
    </strong><small>{state.source}</small>
  </dd></div>;
}
