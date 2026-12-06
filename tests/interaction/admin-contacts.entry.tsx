import { render } from 'preact';
import { useState } from 'preact/hooks';
import { ContactsDirectory } from '../../src/admin/ContactsDirectory';
import '../../src/admin/admin.css';
function Fixture() {
  const [student, setStudent] = useState<{ id: string; name: string; enrollmentId?: string }>();
  const [guardians, setGuardians] = useState(false);
  return <div class="mima-admin"><main class="mima-admin-wrap mima-admin-main">
    {student && <section aria-label="Selected student"><h2 tabIndex={-1} ref={(element) => element?.focus()}>{student.name}</h2>
      <p>{student.enrollmentId}</p><button type="button" onClick={() => setStudent(undefined)}>Back to list</button></section>}
    {guardians && <section><h2>Guardian name search</h2><button type="button" onClick={() => setGuardians(false)}>Back to contacts</button></section>}
    <div hidden={!!student || guardians}><ContactsDirectory session={{ coachToken: 'fixture-only', personalToken: 'fixture-only' }}
      onUnauthorized={() => { document.body.dataset.denied = 'true'; }} onSelect={setStudent} onGuardians={() => setGuardians(true)} /></div>
  </main></div>;
}
render(<Fixture />, document.getElementById('app')!);
