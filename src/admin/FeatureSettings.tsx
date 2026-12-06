import { AdminLoading, AdminReadError } from './AdminReadState';
import { FeatureFlagComparison } from './FeatureFlagComparison';
import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import type { AdminFeatureSettings } from './directoryTypes';
import { useAdminResource } from './useAdminResource';
import './directory.css';

export function FeatureSettings({ session, onUnauthorized }: { session: AdminSession; onUnauthorized: () => void }) {
  const [revision, setRevision] = useState(0);
  const { data, failed, errorStatus } = useAdminResource<AdminFeatureSettings>('feature-settings', session, revision, onUnauthorized, true);

  return (
    <section aria-labelledby="admin-settings-title">
      <div class="mima-admin-section-heading">
        <h2 id="admin-settings-title">Settings &amp; feature flags</h2>
        <button type="button" onClick={() => setRevision((value) => value + 1)}>Refresh</button>
      </div>
      {failed && <AdminReadError label="feature settings" status={errorStatus} onRetry={() => setRevision((value) => value + 1)} />}
      {data ? <FeatureFlagComparison data={data} /> : !failed && <AdminLoading label="feature settings" />}
    </section>
  );
}
