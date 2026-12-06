import { useState } from 'preact/hooks';
import type { AdminFeatureSettings, SettingsSite } from './directoryTypes';
import './feature-flag-comparison.css';

const sites: SettingsSite[] = ['TEST', 'LIVE'];

export function FeatureFlagComparison({ data }: { data: AdminFeatureSettings }) {
  const [name, setName] = useState('');
  const [differences, setDifferences] = useState(false);
  const query = name.trim().toLowerCase();
  const flags = data.flags.filter((flag) =>
    (!differences || flag.TEST !== flag.LIVE) &&
    `${flag.label} ${flag.name}`.toLowerCase().includes(query),
  );

  return (
    <>
      <p>The current site shows runtime settings. The other site shows repository defaults and may have its own overrides.</p>
      <div class="mima-admin-actions mima-admin-flag-filters">
        <label>Find a feature
          <input type="search" placeholder="Label or flag name" value={name} onInput={(event) => setName(event.currentTarget.value)} />
        </label>
        <label class="mima-admin-flag-differences">
          <input type="checkbox" checked={differences} onChange={(event) => setDifferences(event.currentTarget.checked)} />
          Differences only
        </label>
      </div>
      <p role="status">{flags.length} of {data.flags.length} flags shown.</p>
      {flags.length ? <table class="mima-admin-table mima-admin-settings mima-admin-flag-comparison" aria-label="TEST and LIVE feature flag comparison">
        <thead>
          <tr>
            <th scope="col">Feature</th>
            {sites.map((site) => <th key={site} scope="col">{site}<small>{site === data.currentSite ? 'Current site' : 'Defaults'}</small></th>)}
          </tr>
        </thead>
        <tbody>
          {flags.map((flag) => <tr key={flag.name}>
            <th scope="row">{flag.label}<small>{flag.name}</small></th>
            {sites.map((site) => <td key={site}><span class="mima-admin-chip" data-enabled={flag[site]}>{flag[site] ? 'On' : 'Off'}</span></td>)}
          </tr>)}
        </tbody>
      </table> : <p class="mima-admin-empty">No flags match these filters.</p>}
    </>
  );
}
