import { del, keys } from 'idb-keyval';
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, NetworkError, mockApi, type EnrollmentSuggestion, type PinSettings } from '../api';
import { chipLabel } from '../domain/attendanceDetail';
import { formatPhone } from '../domain/names';
import { smsUrl, telUrl } from '../lib/quo';
import { adminOpen, elevation, gym, linkFallback, pinPrompt, rememberStudioPin, requestPin, submitPrompt, testToolsOpen, toast, lock } from '../state/store';
import { clearQueue, queue, retryErrors, wakeAll } from '../sync/syncEngine';
import { PinPad } from './PinPad';
import { setTestTool, testTools } from '../testTools';
import { formatClockTime } from '../domain/dates';
import { clock } from '../lib/clock';
import { lastClassEndMs } from '../domain/timeTracking';
import {
  backToRealTime,
  forgetVerifier,
  goBeforeFirstClass,
  jumpPastAutoClockOut,
  openTimeEntries,
  resetTimeClock,
  testClockOffset,
  timeTravel,
  todaySchedule,
  TT,
} from '../state/timeClock';
import { beltReferenceOpen } from './BeltReference';
import { APP_VERSION } from '../config';
import { applyAppUpdate, checkForAppUpdate, latestVersionLabel, updateStatus } from '../state/appUpdate';

/** Shown when the Quo deep link didn't open (offer tel: or sms: as a fallback). */
export function LinkFallbackSheet() {
  const lf = linkFallback.value;
  if (!lf) return null;
  const close = () => (linkFallback.value = null);
  const fallback = lf.kind === 'call' ? telUrl(lf.phone) : smsUrl(lf.phone);
  return (
    <div class="modal-wrap scrim--dim" onClick={close}>
      <div class="sheet small-sheet" role="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>Quo didn’t open</h2>
        <p>
          {lf.kind === 'call' ? 'Call' : 'Text'} {lf.name} at {formatPhone(lf.phone)} another way? Quo may not be
          installed on this iPad, or links from the Home Screen app may need a device test.
        </p>
        <div class="btn-row">
          {fallback && (
            <a class="btn btn--dark" href={fallback} onClick={close}>
              {lf.kind === 'call' ? 'Use Phone (tel:)' : 'Use Messages (sms:)'}
            </a>
          )}
          <a class="btn" href={lf.tried} onClick={close}>
            Try Quo again
          </a>
          <button class="btn" onClick={close}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

function Switch({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return <button class={`switch ${on ? 'switch--on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={onToggle} />;
}

/** Phase 1 test tools (tap the TEST MODE strip). */
export function TestToolsSheet() {
  if (!testToolsOpen.value) return null;
  const t = testTools.value;
  const close = () => (testToolsOpen.value = false);
  return (
    <div class="modal-wrap scrim--dim" onClick={close}>
      <div class="sheet tools" role="dialog" aria-label="Test tools" onClick={(e) => e.stopPropagation()}>
        <h2>Test tools (Phase 1)</h2>
        <p>
          Everything here is mock TEST data stored on this iPad. Nothing is sent to Airtable, Zapier, Quo, or anyone else.
          Test PINs: every code is 1234 for now (studio, Coach, Admin, and Coach Gabe’s, Coach Milo’s and Thea’s clock-in PINs).
        </p>
        <div class="tool-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div>
            Time clock (TEST clock {formatClockTime(clock.now())}
            {testClockOffset.value ? `, ${testClockOffset.value > 0 ? '+' : '−'}${Math.abs(testClockOffset.value)} min` : ', real time'})
            <small>
              Login screen: only in the {TT.loginWindowMinutesBeforeClass} min before a class starts. Auto clock-out: an entry still
              open {TT.autoClockOutAfterLastClassMinutes / 60} h after the last class closes at last class end +{' '}
              {TT.autoClockOutAtLastClassEndPlusMinutes} min
              {lastClassEndMs(todaySchedule.value) != null
                ? ` (today: runs ${formatClockTime(lastClassEndMs(todaySchedule.value)! + TT.autoClockOutAfterLastClassMinutes * 60_000)}, closes at ${formatClockTime(lastClassEndMs(todaySchedule.value)! + TT.autoClockOutAtLastClassEndPlusMinutes * 60_000)})`
                : ''}
              . Moving the clock is in memory only; reloading goes back to real time.
            </small>
          </div>
          <div class="chips">
            <button class="chip" onClick={() => goBeforeFirstClass(60)}>
              1 h before first class
            </button>
            <button class="chip" onClick={() => timeTravel(15)}>
              +15 min
            </button>
            <button class="chip" onClick={() => timeTravel(60)}>
              +1 hour
            </button>
            <button class="chip" onClick={() => jumpPastAutoClockOut()}>
              Jump past auto clock-out
            </button>
            <button class="chip" onClick={() => backToRealTime()}>
              Back to real time
            </button>
            <button
              class="chip"
              title="Shows the studio passcode again; on unlock the roster opens on the next upcoming class for the TEST clock"
              onClick={() => {
                testToolsOpen.value = false;
                lock();
              }}
            >
              Lock now (reopen)
            </button>
          </div>
        </div>
        <div class="tool-row">
          <div>
            Time entries
            <small>Staff hours: filter, edit with a reason, export CSV. Needs the Admin PIN.</small>
          </div>
          <button
            class="btn"
            onClick={() => {
              testToolsOpen.value = false;
              void openTimeEntries();
            }}
          >
            Open
          </button>
        </div>
        <div class="tool-row">
          <div>
            Belt reference
            <small>Every belt in the config, Gray-Black through Green-Black first.</small>
          </div>
          <button
            class="btn"
            onClick={() => {
              testToolsOpen.value = false;
              beltReferenceOpen.value = true;
            }}
          >
            Open
          </button>
        </div>
        <div class="tool-row">
          <div>
            Admin settings
            <small>PIN settings (stub) and the “Suggest as enrollment” queue. Needs the Admin PIN.</small>
          </div>
          <button
            class="btn"
            onClick={() => {
              testToolsOpen.value = false;
              adminOpen.value = true;
            }}
          >
            Open
          </button>
        </div>
        <div class="tool-row">
          <div>
            Simulate offline
            <small>Like airplane mode: taps still flip cards and queue. Real airplane mode works too.</small>
          </div>
          <Switch
            on={t.offline}
            label="Simulate offline"
            onToggle={() => {
              setTestTool('offline', !t.offline);
              if (t.offline) setTimeout(wakeAll, 50);
            }}
          />
        </div>
        <div class="tool-row">
          <div>
            Simulate server errors
            <small>Writes fail, cards show “Not saved · Retry”, the chip shows Error.</small>
          </div>
          <Switch on={t.failWrites} label="Simulate server errors" onToggle={() => setTestTool('failWrites', !t.failWrites)} />
        </div>
        <div class="tool-row">
          <div>
            Proxy latency: {t.latencyMs} ms
            <small>How long each simulated proxy call takes.</small>
          </div>
          <div class="chips">
            {[50, 250, 1200].map((ms) => (
              <button key={ms} class={`chip ${t.latencyMs === ms ? 'chip--on' : ''}`} onClick={() => setTestTool('latencyMs', ms)}>
                {ms} ms
              </button>
            ))}
          </div>
        </div>
        <div class="tool-row" style={{ alignItems: 'flex-start', flexDirection: 'column' }}>
          <div>Write queue ({queue.value.length})</div>
          <div class="queue-list" style={{ width: '100%' }}>
            {queue.value.length === 0
              ? 'Empty — everything is synced.'
              : queue.value.map((e) => (
                  <div key={e.key}>
                    {e.state === 'error' ? '✕' : '…'} {e.key} {e.op.kind === 'present' || e.op.kind === 'mark' ? `→ ${e.op.value}` : ''}{' '}
                    {e.attempts ? `(tries ${e.attempts})` : ''} {e.error ? `— ${e.error}` : ''}
                  </div>
                ))}
          </div>
          <div class="btn-row" style={{ display: 'flex', gap: '8px' }}>
            <button class="btn" onClick={() => retryErrors()}>
              Retry errors
            </button>
          </div>
        </div>

        <div class="tool-row">
          <div>
            Check for updates
            <small>
              {updateStatus.value.kind === 'checking' && 'Checking…'}
              {updateStatus.value.kind === 'latest' && latestVersionLabel(APP_VERSION)}
              {updateStatus.value.kind === 'available' &&
                `Version ${updateStatus.value.publishedVersion} is available.`}
              {updateStatus.value.kind === 'applying' && 'Updating…'}
              {updateStatus.value.kind === 'idle' && `This iPad is running v${APP_VERSION}.`}
            </small>
          </div>
          {updateStatus.value.kind === 'available' || updateStatus.value.kind === 'applying' ? (
            <button
              class="btn btn--dark"
              disabled={updateStatus.value.kind === 'applying'}
              onClick={() => void applyAppUpdate()}
            >
              {updateStatus.value.kind === 'applying' ? 'Updating…' : 'Refresh'}
            </button>
          ) : (
            <button
              class="btn"
              disabled={updateStatus.value.kind === 'checking'}
              onClick={() => void checkForAppUpdate({ ignoreDismiss: true })}
            >
              {updateStatus.value.kind === 'checking' ? 'Checking…' : 'Check for updates'}
            </button>
          )}
        </div>
        <div class="tool-row">
          <div>
            Reset test data
            <small>Restores the TEST fixtures for today, clears photos taken here and this iPad’s time clock. Reloads the app.</small>
          </div>
          <button
            class="btn btn--danger"
            onClick={async () => {
              if (!confirm('Reset all TEST data on this iPad?')) return;
              await mockApi.reset();
              await clearQueue();
              await resetTimeClock();
              const ks = await keys();
              await Promise.all(ks.filter((k) => typeof k === 'string' && k.startsWith('cache:')).map((k) => del(k)));
              location.reload();
            }}
          >
            Reset
          </button>
        </div>
        <div class="btn-row" style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '6px' }}>
          <button class="btn btn--dark" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export function Toast() {
  const t = toast.value;
  if (!t) return null;
  return (
    <div class={`toast toast--${t.kind}`} role="status" key={t.id}>
      {t.text}
    </div>
  );
}

/** Coach / Admin PIN prompt (4 digits), used for past-date edits, roster changes, and admin settings. */
export function PinPromptOverlay() {
  const p = pinPrompt.value;
  if (!p) return null;
  return (
    <div class="modal-wrap scrim--dim" style={{ zIndex: 92 }} onClick={() => p.resolve(null)}>
      {/* v1.14.27 (Gabe item 2): the Coach dialog takes the coach's own passcode (first 4 letters of their name, any case) on
          a letter keyboard; "Number pad" switches to the digits for the old numeric coach PIN (still accepted). */}
      {p.role === 'coach' ? (
        <PinPad alpha title="Coach passcode" lede={`${p.lede ? `${p.lede} ` : ''}Your own 4-number PIN, then OK. The old coach PIN works too.`} length={gym.pinPolicy.length} maxLength={8} onSubmit={submitPrompt} onCancel={() => p.resolve(null)} />
      ) : (
        // v1.14.38 (review R2): the shared Admin PIN can be 6 to 8 digits; the pad no longer submits after 4 (OK submits)
        <PinPad title={p.title} lede={p.lede} length={gym.pinPolicy.length} maxLength={8} onSubmit={submitPrompt} onCancel={() => p.resolve(null)} />
      )}
    </div>
  );
}

function PinChanger({
  role,
  token,
  onSaved,
  label,
  saveWith,
}: {
  role: 'studio' | 'coach' | 'admin' | 'staff';
  token: string;
  onSaved: (s: PinSettings) => void;
  /** Placeholder name, e.g. "Thea's". */
  label?: string;
  /** For personal clock-in PINs. */
  saveWith?: (pin: string) => Promise<PinSettings>;
}) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const len = gym.pinPolicy.length;
  const save = async () => {
    setMsg(null);
    if (!new RegExp(`^\\d{${len}}$`).test(a)) return setMsg(`PINs are ${len} digits.`);
    if (a !== b) return setMsg('The two entries don’t match.');
    try {
      onSaved(saveWith ? await saveWith(a) : await api.updatePin(role as 'coach' | 'admin', a, token));
      setA('');
      setB('');
      setMsg('Saved (TEST settings on this iPad).');
    } catch (err) {
      setMsg(err instanceof ApiError || err instanceof NetworkError ? err.message : 'Could not save.');
    }
  };
  return (
    <div class="pin-changer">
      <input type="password" inputMode="numeric" maxLength={len} placeholder={role === 'studio' ? 'New studio passcode' : `New ${label ?? role} PIN`} value={a} onInput={(e) => setA((e.currentTarget as HTMLInputElement).value.replace(/\D/g, ''))} />
      <input type="password" inputMode="numeric" maxLength={len} placeholder="Again" value={b} onInput={(e) => setB((e.currentTarget as HTMLInputElement).value.replace(/\D/g, ''))} />
      <button class="btn" onClick={save}>
        Change
      </button>
      {msg && <span class="pin-changer__msg">{msg}</span>}
    </div>
  );
}

/** Admin settings (Admin PIN): PIN settings stub + the Suggest-as-enrollment stub queue. */
export function AdminSheet() {
  const [state, setState] = useState<{ token: string; pins: PinSettings; suggestions: EnrollmentSuggestion[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = adminOpen.value;

  useEffect(() => {
    if (!open) {
      setState(null);
      setError(null);
      return;
    }
    let alive = true;
    (async () => {
      const s = await requestPin('admin', 'PIN settings and the enrollment-suggestion queue need the Admin PIN.');
      if (!alive) return;
      if (!s || s.role !== 'admin') {
        adminOpen.value = false;
        return;
      }
      try {
        const [pins, suggestions] = await Promise.all([api.getPinSettings(s.token), api.listSuggestions(s.token)]);
        if (alive) setState({ token: s.token, pins, suggestions });
      } catch (err) {
        if (alive) setError(err instanceof NetworkError ? 'Admin settings need wifi.' : err instanceof Error ? err.message : 'Could not load.');
      }
    })();
    return () => {
      alive = false;
    };
  }, [open]);

  if (!open || (!state && !error)) return null;
  const close = () => {
    adminOpen.value = false;
    if (elevation.value?.role === 'admin') elevation.value = null; // leave admin mode on close
  };
  return (
    <div class="modal-wrap scrim--dim" onClick={close}>
      <div class="sheet tools admin" role="dialog" aria-label="Admin settings" onClick={(e) => e.stopPropagation()}>
        <h2>Admin settings</h2>
        <p>
          Phase 1 stub: these live in the mock backend on this iPad. Phase 2 proposal (needs 💯): an Airtable Settings
          table holds the studio passcode, Coach PIN and Admin PIN, read through the proxy; the app never embeds them.
        </p>
        {error && <div class="form-error">{error}</div>}
        {state && (
          <>
            <div class="tool-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div>
                Studio passcode <small>{state.pins.length} digits · {state.pins.studio.updatedAt ? `changed ${new Date(state.pins.studio.updatedAt).toLocaleString()}` : 'TEST default'}</small>
              </div>
              <PinChanger
                role="studio"
                token={state.token}
                saveWith={async (pin) => {
                  const r = await api.updatePin('studio', pin, state.token);
                  rememberStudioPin(pin);
                  return r;
                }}
                onSaved={(pins) => setState({ ...state, pins })}
              />
            </div>
            <div class="tool-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div>
                Coach PIN <small>{state.pins.length} digits · {state.pins.coach.updatedAt ? `changed ${new Date(state.pins.coach.updatedAt).toLocaleString()}` : 'TEST default'}</small>
              </div>
              <PinChanger role="coach" token={state.token} onSaved={(pins) => setState({ ...state, pins })} />
            </div>
            <div class="tool-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div>
                Admin PIN <small>{state.pins.length} digits · {state.pins.admin.updatedAt ? `changed ${new Date(state.pins.admin.updatedAt).toLocaleString()}` : 'TEST default'}</small>
              </div>
              <PinChanger role="admin" token={state.token} onSaved={(pins) => setState({ ...state, pins })} />
            </div>
            {state.pins.staff.map((sp) => (
              <div key={sp.staffId} class="tool-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                <div>
                  {sp.label}’s clock-in PIN{' '}
                  <small>
                    personal, {state.pins.length} digits ·{' '}
                    {sp.updatedAt ? `changed ${new Date(sp.updatedAt).toLocaleString()}` : sp.set ? 'TEST default' : 'not set yet'}
                    {gym.pinPolicy.requireUniquePins
                      ? ' · must differ from the studio, Coach, Admin and other staff PINs'
                      : ' · uniqueness is off, so codes may match'}
                  </small>
                </div>
                <PinChanger
                  role="staff"
                  label={`${sp.label}’s`}
                  token={state.token}
                  saveWith={async (pin) => {
                    const r = await api.updateStaffPin(sp.staffId, pin, state.token);
                    forgetVerifier(sp.staffId);
                    return r;
                  }}
                  onSaved={(pins) => setState({ ...state, pins })}
                />
              </div>
            ))}
            <div class="tool-row">
              <div>
                Time entries
                <small>Staff hours: filter by person, date and pay period, edit with a reason, add a missing entry, export CSV.</small>
              </div>
              <button
                class="btn"
                onClick={() => {
                  adminOpen.value = false;
                  void openTimeEntries();
                }}
              >
                Open
              </button>
            </div>
            <div class="tool-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div>
                Suggested enrollments ({state.suggestions.length})
                <small>Queued from Add student and Coach view. Nothing here creates an Enrollment.</small>
              </div>
              <div class="queue-list suggestions">
                {state.suggestions.length === 0
                  ? 'None yet.'
                  : state.suggestions.map((sg) => (
                      <div key={sg.id}>
                        <b>{sg.studentName}</b> → {sg.classLabel} as {chipLabel(sg.proposedDetail)}
                        {sg.newStudent ? ' (new student)' : ''} · {new Date(sg.requestedAt).toLocaleString()}
                      </div>
                    ))}
              </div>
            </div>
          </>
        )}
        <div class="btn-row" style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '6px' }}>
          <button class="btn btn--dark" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
