// Standalone fixture entry: exercises the unregistered AdminHome component without editing the shared app.
import { render } from 'preact';
import { useState } from 'preact/hooks';
import type { AdminDestination } from '../../src/admin/AdminMenu';
import { AdminDeclutterHome } from '../../src/admin/AdminHome';
import '../../src/admin/admin.css';

function Fixture() {
  const [selected, setSelected] = useState<AdminDestination | null>(null);
  return (
    <div class="mima-admin">
      <main class="mima-admin-wrap mima-admin-main">
        {selected && (
          <section aria-label="Selected destination">
            <h2 tabIndex={-1} ref={(el) => el?.focus()}>{selected}</h2>
            <button type="button" onClick={() => setSelected(null)}>Back to menu</button>
          </section>
        )}
        <div hidden={!!selected}>
          <AdminDeclutterHome
            session={{ coachToken: 'fixture-only', personalToken: 'fixture-only' }}
            trendsEnabled
            onUnauthorized={() => { document.body.dataset.denied = 'true'; }}
            onSelect={setSelected}
          />
        </div>
      </main>
    </div>
  );
}

render(<Fixture />, document.getElementById('app')!);
