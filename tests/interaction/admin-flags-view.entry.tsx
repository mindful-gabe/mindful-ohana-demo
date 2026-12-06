// Standalone fixture entry: no shared registration or auth code edits required.
import { render } from 'preact';
import { FeatureFlagsView } from '../../src/admin/FeatureFlagsView';
import '../../src/admin/admin.css';

render(<div class="mima-admin"><main class="mima-admin-wrap mima-admin-main">
  <FeatureFlagsView session={{ coachToken: 'fixture-only', personalToken: 'fixture-only' }}
    onUnauthorized={() => { document.body.dataset.denied = 'true'; }} />
</main></div>, document.getElementById('app')!);
