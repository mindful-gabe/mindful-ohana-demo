// Standalone fixture entry: exercises the unregistered component without editing the shared app.
import { render } from 'preact';
import { useState } from 'preact/hooks';
import { TrialsWaitlist } from '../../src/admin/TrialsWaitlist';
import '../../src/admin/admin.css';
function Fixture() {
  const [student, setStudent] = useState<{ id: string; name: string; enrollmentId?: string }>();
  return <div class="mima-admin"><main class="mima-admin-wrap mima-admin-main">
    {student && <section aria-label="Selected student"><h2 tabIndex={-1} ref={(element) => element?.focus()}>{student.name}</h2>
      <p>{student.enrollmentId}</p><button type="button" onClick={() => setStudent(undefined)}>Back to list</button></section>}
    <div hidden={!!student}><TrialsWaitlist session={{ coachToken: 'fixture-only', personalToken: 'fixture-only' }}
      onUnauthorized={() => { document.body.dataset.denied = 'true'; }} onSelect={setStudent} /></div>
  </main></div>;
}
render(<Fixture />, document.getElementById('app')!);
