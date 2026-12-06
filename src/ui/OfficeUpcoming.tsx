// v1.14.5 (Gabe 20 Nov 2026 1:38 PM, item 2): Office > Upcoming attendance (Admin). Shows what the rolling 3-week generator
// would create (dry run, read only) and, only when MIMA_ROLLING_GENERATE=1 is set on the site, a "Create N rows" button.
// Nothing is ever deleted from here. v1.14.18: the Sunday cleanup TAGS rows (soft delete); this shows a dry-run count only.
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, type RollingReport } from '../api';
import { formatShortDayYear } from '../domain/dates';

// v1.14.36 (item 8): the shared Admin-session helper (Admin elevation, or Office unlocked inside Admin)
import { adminToken } from '../state/adminSession';
const ERR: Record<string, string> = {
  generate_off: 'Creating rows is switched off on this site (MIMA_ROLLING_GENERATE). The dry run above is all that runs.',
  confirm_mismatch: 'Airtable changed since this check. Check again, then create.',
  closures_not_confirmed: 'Tick that the built-in holiday list is right first (the studio calendar is not connected).',
  incomplete_read: 'Airtable had more rows than one read allows. Nothing was created.',
  admin_only: 'Needs the Admin PIN.',
};

// v1.14.47 (CALAHR round 2, item 2): the last dry run is kept for this session (shown at once, re-checked behind it) and
// Office prefetches it a few seconds after it opens.
let upcomingCache: RollingReport | null = null;
let upcomingInFlight: Promise<RollingReport | null> | null = null;
function readPlan(t: string): Promise<RollingReport | null> {
  if (!upcomingInFlight) {
    upcomingInFlight = api.getRollingPlan(t).then((plan) => (upcomingCache = plan)).finally(() => { upcomingInFlight = null; });
  }
  return upcomingInFlight;
}
export function prefetchUpcoming(): void {
  const t = adminToken();
  if (!t || upcomingCache || upcomingInFlight) return;
  void readPlan(t).catch(() => undefined);
}
export function resetUpcomingCacheForTests() {
  upcomingCache = null;
  upcomingInFlight = null;
}

export function OfficeUpcoming() {
  const [r, setR] = useState<RollingReport | null>(() => upcomingCache);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const check = async () => {
    const t = adminToken();
    if (!t) return setMsg(ERR.admin_only);
    setBusy(true);
    setMsg(null);
    try {
      setR(await readPlan(t));
    } catch (e) {
      setMsg(e instanceof ApiError ? ERR[e.code] ?? e.message : 'Could not reach Airtable. Try again with wifi.');
    }
    setBusy(false);
  };
  useEffect(() => void check(), []);
  const create = async () => {
    const t = adminToken();
    if (!t || !r) return;
    setBusy(true);
    try {
      const out = await api.runRolling({ confirm: r.runId, acceptBuiltInClosures: ok }, t);
      setMsg(`Created ${out.created ?? 0} rows for ${formatShortDayYear(out.window.from)} to ${formatShortDayYear(out.window.to)}.`);
      upcomingCache = null;
      setR(await readPlan(t));
    } catch (e) {
      setMsg(e instanceof ApiError ? ERR[e.code] ?? e.message : 'Could not reach Airtable. Nothing was created.');
    }
    setBusy(false);
  };
  const byDate = new Map<string, number>();
  for (const c of r?.creates ?? []) byDate.set(c.date, (byDate.get(c.date) ?? 0) + 1);
  return (
    <div class="wlk upcoming">
      <h2 class="wlk__title">Upcoming attendance <small>next 3 class weeks · Admin</small></h2>
      <p class="office__hint">Rows for the coming three weeks are made from Enrollments (the "Generate_Attendance_For_All_Days" view). Rows that already exist are kept as they are; holidays are skipped. Future rows show on the iPad as not marked and never count toward attendance. Nothing is deleted here.</p>
      <button type="button" class="msg-btn" disabled={busy} onClick={() => void check()}>{busy ? 'Checking…' : 'Check again (dry run)'}</button>
      {msg && <p class="office__error">{msg}</p>}
      {!r && busy && <p class="pin-status" role="status"><span class="pin-spinner" aria-hidden="true" /> Checking the next 3 weeks…</p>}
      {r && (
        <>
          <p class="upcoming__sum" data-testid="upcoming-sum">
            {formatShortDayYear(r.window.from)} to {formatShortDayYear(r.window.to)}: <b>{r.counts.create}</b> rows to create · {r.counts.exists} already there · {r.counts.closed} on closed days{r.counts.paused ? ` · ${r.counts.paused} during a pause` : ''}
            {r.counts.problems ? ` · ${r.counts.problems} enrollments need a look` : ''}
          </p>
          {r.closed.length > 0 && <p class="office__hint">Closed: {r.closed.map((c) => `${formatShortDayYear(c.date)} (${c.title})`).join(', ')}</p>}
          {r.warnings.map((w) => <p key={w} class="office__hint">{w}</p>)}
          <ul class="upcoming__days">
            {[...byDate].map(([d, n]) => <li key={d}><span>{formatShortDayYear(d)}</span><b>{n}</b></li>)}
          </ul>
          <p class="office__hint">Sunday cleanup (dry run only): {r.deleteDryRun.candidates} untouched future rows would be tagged for deletion and remade. {r.deleteDryRun.note}</p>
          {r.enabled ? (
            <div class="upcoming__go">
              {r.warnings.length > 0 && (
                <label class="upcoming__ok"><input type="checkbox" checked={ok} onChange={(e) => setOk((e.target as HTMLInputElement).checked)} /> The built-in holiday list is right for these weeks</label>
              )}
              <button type="button" class="msg-btn msg-btn--primary" disabled={busy || r.counts.create === 0} onClick={() => void create()}>Create {r.counts.create} rows</button>
            </div>
          ) : (
            <p class="office__hint">Creating rows is switched off on this site (MIMA_ROLLING_GENERATE is not 1).</p>
          )}
        </>
      )}
    </div>
  );
}
