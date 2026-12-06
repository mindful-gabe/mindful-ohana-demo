// Platform phase 2: Office mode can read the server-side log lines for a day (GET /api/platform/serverlog, iPad
// session + Admin session). Read only. Phone numbers are masked by the server; no message text is returned.
import { adminToken } from '../state/adminSession';
import { signal } from '@preact/signals';
import { API_MODE } from '../api';
import { STUDIO_TZ, todayInStudioTz } from '../domain/dates';
import { deviceSession } from '../state/store';

export interface ServerLog {
  date: string;
  stored: boolean;
  beacons: { at: string; line: string }[];
  reviews: { at: string | null; by: string | null; kind: string | null; result: string | null; to: string | null; edited: boolean }[];
  texts: { at: string | null; by: string | null; to: string | null; status: string | null; test: boolean }[];
}

const open = signal(false);
const state = signal<{ loading: boolean; error: string | null; log: ServerLog | null }>({ loading: false, error: null, log: null });

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-US', { timeZone: STUDIO_TZ, hour: 'numeric', minute: '2-digit' }) : '—');

export async function fetchServerLog(date: string, fetchImpl: typeof fetch = fetch): Promise<ServerLog> {
  const dev = deviceSession.peek();
  // v1.14.38 (review): the shared Admin-session helper (works inside Admin's Office & settings too)
  const admin = adminToken();
  if (!dev || !admin) throw new Error('Admin timed out. Close Admin and open it again.');
  const r = await fetchImpl(`/api/platform/serverlog?date=${encodeURIComponent(date)}`, {
    headers: { Authorization: `Bearer ${dev.token}`, 'X-Coach-Token': admin },
  });
  if (r.status === 403) throw new Error('The server log needs the Admin PIN.');
  if (!r.ok) throw new Error(`The server log could not be read (error ${r.status}).`);
  return (await r.json()) as ServerLog;
}

async function load() {
  if (API_MODE === 'mock') {
    state.value = { loading: false, error: 'Demo mode: there is no server log on this iPad build.', log: null };
    return;
  }
  state.value = { ...state.value, loading: true, error: null };
  try {
    state.value = { loading: false, error: null, log: await fetchServerLog(todayInStudioTz()) };
  } catch (err) {
    state.value = { loading: false, error: err instanceof Error ? err.message : 'Could not load.', log: null };
  }
}

export function ServerLogPanel() {
  const s = state.value;
  const l = s.log;
  return (
    <section class="serverlog" aria-label="Server log">
      <div class="serverlog__head">
        <h3>Server log (today)</h3>
        <button
          class="msg-btn msg-btn--ghost"
          onClick={() => {
            open.value = !open.value;
            if (open.value) void load();
          }}
        >
          {open.value ? 'Hide' : 'Show'}
        </button>
        {open.value && (
          <button class="msg-btn msg-btn--ghost" disabled={s.loading} onClick={() => void load()}>
            {s.loading ? 'Loading…' : 'Refresh'}
          </button>
        )}
      </div>
      {open.value && s.error && <p class="office__empty">{s.error}</p>}
      {open.value && l && (
        <div>
          {!l.beacons.length && !l.reviews.length && !l.texts.length && <p class="office__empty">No server log lines for {l.date}.</p>}
          {l.texts.map((t) => (
            <div class="serverlog__row">
              {time(t.at)} text to {t.to ?? '?'} by {t.by ?? '?'}: {t.status ?? '?'}
              {t.test ? ' (TEST)' : ''}
            </div>
          ))}
          {l.reviews.map((r) => (
            <div class="serverlog__row">
              {time(r.at)} review {r.kind ?? ''} to {r.to ?? '?'} by {r.by ?? '?'}: {r.result ?? '?'}
              {r.edited ? ' (edited)' : ''}
            </div>
          ))}
          {l.beacons.map((b) => (
            <div class="serverlog__row">
              {time(b.at)} {b.line}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
