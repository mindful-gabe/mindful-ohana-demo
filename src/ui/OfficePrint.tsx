// v1.9.7: Office "Print / export" for Renee (MIMA_OFFICE_PRINT). A one-page-ish day sheet to print (or save as PDF)
// and CSV downloads of what Office already loaded. READ only: nothing is fetched beyond the existing Office reads,
// nothing is written, nothing is sent. No phone numbers on the sheet or in the files.
import { signal } from '@preact/signals';
import { createPortal } from 'preact/compat';
import { useEffect } from 'preact/hooks';
import { classSummaries, missedTwoPlus, onboardingThisWeek, reviewCounts, trialsThisWeek, weekOf } from '../domain/officeHome';
import { buildWeekSignInSheets, weekDaysMonSat, type WeekSignInSheet } from '../domain/signInSheet';
import { buildBeltSheets } from '../domain/beltSheet';
import { attentionCsv, csvName, followupsCsv, membershipsCsv, walkInsCsv } from '../domain/officePrint';
import { STAGE_LABEL } from '../domain/pipeline';
import { REQUEST_LABEL, STATUS_LABEL } from '../domain/requests';
import { SUGGESTION_LABEL } from '../domain/walkIns';
import { formatFull, formatMonthDay, STUDIO_TZ } from '../domain/dates';
import { money } from '../domain/memberships';
import { api } from '../api';
import { classes, rows, selectedDate, showToast } from '../state/store';
import { dueRows, officeData, officeRows, officeStatus, openNotes, openRequests } from '../state/office';
import { messages } from '../state/messages';
import { loadRetention, retentionRows, retentionStudents } from '../state/retention';
import { loadMemberships, membershipAttention, membershipViews, membershipsData } from '../state/memberships';
import { followupWalkIns, loadWalkIns, openWalkIns, walkInCards, walkInMarks, walkInsData } from '../state/walkIns';

export const officePrintOpen = signal(false);
/** v1.9.8: which page the print view shows. */
export const officePrintMode = signal<'day' | 'signin' | 'belts'>('day');

/** v1.9.9: the week's sign-in sheets (Mon-Sat), loaded with the existing read-only roster route, one day at a time. */
export const signinWeek = signal<{ state: 'idle' | 'loading' | 'ready' | 'error'; sheets: WeekSignInSheet[] }>({ state: 'idle', sheets: [] });
export async function loadSigninWeek(date: string): Promise<void> {
  signinWeek.value = { state: 'loading', sheets: [] };
  try {
    const days = [];
    for (const d of weekDaysMonSat(date)) {
      const t = await api.getRoster(d);
      days.push({ date: d, classes: t.classes ?? [], rows: t.rows ?? [] });
    }
    signinWeek.value = { state: 'ready', sheets: buildWeekSignInSheets(days) };
  } catch {
    signinWeek.value = { state: 'error', sheets: [] };
  }
}

/** Saves a CSV file on the iPad (Safari shows its download / share sheet). */
export function downloadCsv(name: string, csv: string): void {
  try {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    showToast(`Saved ${name}`, 'info');
  } catch {
    showToast("Couldn't make the file on this device.", 'error');
  }
}

/** Office bar button (only where the server has MIMA_OFFICE_PRINT on). */
export function OfficePrintButton() {
  if (!officeStatus.value?.print) return null;
  return (
    <button class="msg-btn msg-btn--ghost" onClick={() => (officePrintOpen.value = true)} title="Print the day sheet or download CSV files">
      Print / export
    </button>
  );
}

const tz = STUDIO_TZ === 'Pacific/Honolulu' ? ' HST' : '';
const SHOW = 25;

export function OfficePrintSheet() {
  const open = officePrintOpen.value;
  const st = officeStatus.value;
  useEffect(() => {
    if (!open) return;
    officePrintMode.value = 'day';
    document.documentElement.classList.add('oprint-on');
    if (st?.retention) void loadRetention();
    if (st?.memberships) void loadMemberships();
    if (st?.walkIns) void loadWalkIns();
    return () => document.documentElement.classList.remove('oprint-on');
  }, [open]);
  if (!open || !st?.print || typeof document === 'undefined') return null;
  const d = officeData.value;
  const today = d?.today ?? selectedDate.value;
  const date = today.replace(/[^0-9-]/g, '');
  const due = [...dueRows.value.overdue, ...dueRows.value.today];
  const cls = classSummaries(rows.value, classes.value);
  const trials = d ? trialsThisWeek(d.items, today) : [];
  const onboarding = onboardingThisWeek(retentionStudents.value, today);
  const missed = missedTwoPlus(retentionRows.value.map((r) => r.signals));
  const walk = [...followupWalkIns.value, ...openWalkIns.value];
  const att = membershipAttention.value;
  const review = reviewCounts(messages.value);
  const w = weekOf(today);
  const printedAt = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: STUDIO_TZ }) + tz;
  const signin = officePrintMode.value === 'signin' && !!st.signin;
  const sheets = signin ? signinWeek.value.sheets : [];
  const belts = officePrintMode.value === 'belts' && !!st.belts;
  const beltSheets = belts ? buildBeltSheets(rows.value, classes.value, selectedDate.value) : [];
  const markOf = (k: string) => walkInMarks.value[k]?.status ?? 'to review';
  return createPortal(
    <div class="oprint" role="dialog" aria-label="Admin day sheet">
      <div class="oprint__bar">
        <b>Print / export</b>
        <span class="office__hint">Read only. Uses what Admin already loaded; no phone numbers.</span>
        <div class="oprint__btns">
          <button class="msg-btn" onClick={() => window.print()}>
            {signin ? 'Print sign-in sheets' : belts ? 'Print belt review sheets' : 'Print day sheet'}
          </button>
          {st.signin && (
            <button class="msg-btn msg-btn--ghost" onClick={() => { officePrintMode.value = signin ? 'day' : 'signin'; if (!signin) void loadSigninWeek(today); }}>
              {signin ? 'Back to day sheet' : 'Class sign-in sheets'}
            </button>
          )}
          {st.belts && (
            <button class="msg-btn msg-btn--ghost" onClick={() => (officePrintMode.value = belts ? 'day' : 'belts')}>
              {belts ? 'Back to day sheet' : 'Belt review sheets'}
            </button>
          )}
          {d && (
            <button class="msg-btn msg-btn--ghost" onClick={() => downloadCsv(csvName('follow-ups', date), followupsCsv(officeRows.value))}>
              Follow-ups CSV
            </button>
          )}
          {st.memberships && membershipsData.value && (
            <button class="msg-btn msg-btn--ghost" onClick={() => downloadCsv(csvName('memberships', date), membershipsCsv(membershipViews.value))}>
              Memberships CSV
            </button>
          )}
          {st.memberships && att && (
            <button class="msg-btn msg-btn--ghost" onClick={() => downloadCsv(csvName('needs-attention', date), attentionCsv(att))}>
              Needs attention CSV
            </button>
          )}
          {st.walkIns && walkInsData.value && (
            <button class="msg-btn msg-btn--ghost" onClick={() => downloadCsv(csvName('added-by-hand', date), walkInsCsv(walkInCards.value, markOf))}>
              Added by hand CSV
            </button>
          )}
          <button class="msg-btn msg-btn--ghost" onClick={() => (officePrintOpen.value = false)}>
            Close
          </button>
        </div>
      </div>
      {belts ? (
        <div class="oprint__sheets">
          {beltSheets.length ? (
            beltSheets.map((sh) => (
              <article class="oprint__page oprint__signin oprint__belts" key={sh.classId}>
                <header class="oprint__head">
                  <h1>{sh.label} · belt review</h1>
                  <small>
                    {formatFull(selectedDate.value)} · printed {printedAt} · {sh.lines.length} students · most classes in the last 60 days first
                  </small>
                </header>
                <table>
                  <thead>
                    <tr><th>Student</th><th>Belt</th><th>Time training</th><th>Last 60 days<br />this class / any</th><th class="oprint__tick">Look at</th><th>Coach note</th></tr>
                  </thead>
                  <tbody>
                    {sh.lines.map((l) => (
                      <tr key={l.id}>
                        <td>{l.name}{l.age ? ` (${l.age})` : ''}</td>
                        <td>{l.rank ?? '—'}</td>
                        <td>{l.time ?? '—'}</td>
                        <td>{l.presentsClass ?? '—'} / {l.presentsAny ?? '—'}</td>
                        <td class="oprint__tick">☐</td>
                        <td class="oprint__note" />
                      </tr>
                    ))}
                  </tbody>
                </table>
                <footer class="oprint__foot">Mindful Martial Arts · a conversation starter for coaches, not a promotion. Counts come from Airtable (read only); a dash means unknown. Nothing here was written.</footer>
              </article>
            ))
          ) : (
            <article class="oprint__page"><p class="office__empty">No classes on the roster for this day.</p></article>
          )}
        </div>
      ) : signin ? (
        <div class="oprint__sheets">
          {signinWeek.value.state === 'loading' ? (
            <article class="oprint__page"><p class="office__empty">Loading this week's classes…</p></article>
          ) : signinWeek.value.state === 'error' ? (
            <article class="oprint__page"><p class="office__empty">Couldn't load the week's classes. Check the Wi-Fi and try again.</p></article>
          ) : sheets.length ? (
            sheets.map((sh) => (
              <article class="oprint__page oprint__signin" key={`${sh.weekday}-${sh.classId}`}>
                <header class="oprint__head">
                  <h1>{sh.label} · sign-in sheet</h1>
                  <p class="oprint__dateline">Date: ______________________</p>
                  <small>
                    {sh.weekday}s · {sh.lines.length} on the roster · printed {printedAt} · paper backup, tick Here or Away
                  </small>
                </header>
                <table>
                  <thead>
                    <tr><th>Student</th><th>Belt</th><th class="oprint__tick">Here</th><th class="oprint__tick">Away</th><th>Note</th></tr>
                  </thead>
                  <tbody>
                    {sh.lines.map((l) => (
                      <tr key={l.id}>
                        <td>{l.name}{l.age ? ` (${l.age})` : ''}{l.tag ? <b class="oprint__tag"> {l.tag}</b> : null}</td>
                        <td>{l.rank ?? '—'}</td>
                        <td class="oprint__tick">☐</td>
                        <td class="oprint__tick">☐</td>
                        <td class="oprint__note" />
                      </tr>
                    ))}
                    {[1, 2, 3].map((n) => (
                      <tr key={`w${n}`} class="oprint__blank">
                        <td>Added at the door: ______________________</td><td /><td class="oprint__tick">☐</td><td class="oprint__tick">☐</td><td class="oprint__note" />
                      </tr>
                    ))}
                  </tbody>
                </table>
                <footer class="oprint__foot">Mindful Martial Arts · paper backup (read only). Enter these on the iPad when it is back; nothing here was written to Airtable.</footer>
              </article>
            ))
          ) : (
            <article class="oprint__page"><p class="office__empty">No classes on the roster for this day.</p></article>
          )}
        </div>
      ) : (
      <article class="oprint__page">
        <header class="oprint__head">
          <h1>Admin day sheet · {formatFull(today)}</h1>
          <small>
            Week {formatMonthDay(w.from)} – {formatMonthDay(w.to)} · printed {printedAt} · from Airtable (read only)
          </small>
        </header>

        <section>
          <h2>Classes {selectedDate.value === today ? 'today' : formatMonthDay(selectedDate.value)}</h2>
          {cls.length ? (
            <table>
              <thead>
                <tr><th>Class</th><th>Enrolled</th><th>Trials</th><th>Make-ups</th><th>Present</th><th>Absent</th></tr>
              </thead>
              <tbody>
                {cls.map((c) => (
                  <tr key={c.id}><td>{c.label}</td><td>{c.enrolled}</td><td>{c.trials}</td><td>{c.makeups}</td><td>{c.present}</td><td>{c.absent}</td></tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p class="office__empty">No classes on the roster for this day.</p>
          )}
        </section>

        <section>
          <h2>Follow-ups due ({due.length})</h2>
          {d ? (
            due.length ? (
              <table>
                <thead>
                  <tr><th class="oprint__tick">✓</th><th>Name</th><th>Due</th><th>Stage</th><th>Last action</th><th>Action needed</th></tr>
                </thead>
                <tbody>
                  {due.slice(0, SHOW).map((r) => (
                    <tr key={r.item.id}>
                      <td class="oprint__tick">☐</td>
                      <td>{r.item.name}</td>
                      <td>{r.bucket === 'overdue' ? `Overdue (${r.cadence.due ? formatMonthDay(r.cadence.due) : '—'})` : 'Today'}</td>
                      <td>{STAGE_LABEL[r.stage]}</td>
                      <td>{[r.item.lastActionType, r.item.lastActionOn ? formatMonthDay(r.item.lastActionOn.slice(0, 10)) : null].filter(Boolean).join(' · ') || '—'}</td>
                      <td>{r.item.actionNeeded || r.cadence.why}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p class="office__empty">Nothing due today.</p>
            )
          ) : (
            <p class="office__empty">Admin hasn't loaded yet.</p>
          )}
          {due.length > SHOW && <p class="office__hint">+ {due.length - SHOW} more (download Follow-ups CSV for all)</p>}
        </section>

        <div class="oprint__cols">
          <section>
            <h2>New trials this week ({trials.length})</h2>
            <ul>{trials.slice(0, SHOW).map((t) => <li key={t.id}>{t.name} · {t.trialDate ? formatMonthDay(t.trialDate.slice(0, 10)) : '—'}</li>)}</ul>
          </section>
          {st.retention && (
            <section>
              <h2>Onboarding this week ({onboarding.length})</h2>
              <ul>{onboarding.slice(0, SHOW).map((o) => <li key={o.studentId}>{o.name} · first class {formatMonthDay(o.firstDay)}{o.className ? ` · ${o.className}` : ''}</li>)}</ul>
            </section>
          )}
          {st.retention && (
            <section>
              <h2>Missed 2+ classes ({missed.length})</h2>
              <ul>{missed.slice(0, SHOW).map((m) => <li key={m.student.id}>{m.student.name} · missed {m.missedSinceLast} in a row</li>)}</ul>
            </section>
          )}
          <section>
            <h2>Open requests ({openRequests.value.length})</h2>
            <ul>{openRequests.value.slice(0, SHOW).map((r) => <li key={r.id}>{REQUEST_LABEL[r.type]} · {r.studentName || '—'} · {STATUS_LABEL[r.status]}</li>)}</ul>
          </section>
          {openNotes.value.length > 0 && (
            <section>
              <h2>Notes from Gabe ({openNotes.value.length})</h2>
              <ul>{openNotes.value.slice(0, SHOW).map((n) => <li key={n.id}>{n.title || 'Note'}</li>)}</ul>
            </section>
          )}
          <section>
            <h2>Coach review queue</h2>
            <p>{review.waiting} waiting for a coach · {review.approved} approved, not sent yet</p>
          </section>
        </div>

        {st.walkIns && (
          <section>
            <h2>Added by hand, to review ({walk.length})</h2>
            {walk.length ? (
              <table>
                <thead>
                  <tr><th class="oprint__tick">✓</th><th>Date</th><th>Name</th><th>Class</th><th>Suggested</th><th>History</th></tr>
                </thead>
                <tbody>
                  {walk.slice(0, SHOW).map((c) => (
                    <tr key={c.key}>
                      <td class="oprint__tick">☐</td>
                      <td>{formatMonthDay(c.date)}</td>
                      <td>{c.name}</td>
                      <td>{c.classLabel}</td>
                      <td>{SUGGESTION_LABEL[c.suggestion.kind]}{walkInMarks.value[c.key]?.status === 'followup' ? ' (flagged)' : ''}</td>
                      <td>{c.history}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p class="office__empty">{walkInsData.value ? 'Nothing to review.' : 'Loading…'}</p>
            )}
          </section>
        )}

        {st.memberships && (
          <section>
            <h2>Memberships: needs attention ({att?.count ?? '…'})</h2>
            {att ? (
              <>
                <table>
                  <thead>
                    <tr><th>Issue</th><th>Who</th><th>Plan</th><th>Rate</th></tr>
                  </thead>
                  <tbody>
                    {[
                      ...att.rateWarnings.flatMap((g) => g.rows.map((v) => [g.check, v] as const)),
                      ...att.membersWarnings.map((v) => [v.m.membersCheck ?? 'members check', v] as const),
                      ...att.unusual.map((v) => [`Unusual: ${v.unusual}`, v] as const),
                    ]
                      .slice(0, SHOW)
                      .map(([issue, v]) => (
                        <tr key={`${issue}:${v.m.id}`}><td>{issue}</td><td>{v.familyLabel}</td><td>{v.m.plan ?? v.m.name}</td><td>{money(v.m.monthlyRate)}</td></tr>
                      ))}
                    {att.unbilled.slice(0, SHOW).map((e) => (
                      <tr key={e.id}><td>Billable enrollment, no membership</td><td>{e.student?.name ?? ([e.student?.first, e.student?.last].filter(Boolean).join(' ') || '—')}</td><td>{e.className ?? '—'}</td><td>—</td></tr>
                    ))}
                  </tbody>
                </table>
                {att.expected.length > 0 && <p class="office__hint">{att.expected.reduce((s, g) => s + g.rows.length, 0)} waiting on enrollment rates (expected for now; in the CSV).</p>}
              </>
            ) : (
              <p class="office__empty">Loading…</p>
            )}
          </section>
        )}
        <footer class="oprint__foot">Mindful Martial Arts · Admin (read only) · nothing on this sheet was changed in Airtable</footer>
      </article>
      )}
    </div>,
    document.body,
  );
}
