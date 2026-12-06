// Mindful Ohana v1.1, behind FAMILY_FLAG_FAMILY_HOME, FAMILY_FLAG_CALENDAR_EXPORT (week file) & FAMILY_FLAG_CALENDAR_FEED (private link):
// "This week", "How we reach you" (read-only, masked), attendance by month, signed/revocable .ics calendar export,
// and the offline banner. Read-only when FAMILY_FLAG_REQUESTS is off: no request flows, no edit forms, no sends.
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, type CalendarLinkResponse, type Child, type Reach, type WeekDay, type WeekItem, type WeekState } from './api';
import { addDays, prettyDate } from './domain';
import { calendarFileName, weekToIcs } from './ics';
import { Icon } from './icons';
import { config, flow, home, loadAll, online, showToast, tab } from './store';

const STATE: Record<WeekState, { label: string; cls: string }> = {
  scheduled: { label: 'Class', cls: '' },
  present: { label: 'Was there', cls: 'f-pill--green' },
  missed: { label: 'Missed', cls: 'f-pill--amber' },
  absence: { label: 'Coach knows: away', cls: 'f-pill--amber' },
  requested: { label: 'Requested', cls: 'f-pill--blue' },
  confirmed: { label: 'Confirmed', cls: 'f-pill--green' },
  paused: { label: 'Paused', cls: '' },
};
const KIND: Record<WeekItem['kind'], string> = { regular: '', makeup: 'Make-up · ', trial: 'Trial · ' };

export function itemLabel(i: WeekItem): string {
  return `${KIND[i.kind]}${i.firstName}, ${i.time ? i.time + ' ' : ''}${i.title}: ${STATE[i.state].label}`;
}

/** Home: one row per day for the next 7 days; quiet days collapse into one line; closures shown calmly. */
export function ThisWeek() {
  const h = home.value;
  if (!h) return null;
  const days = h.week.days;
  if (!days.length) return null;
  const reqOn = !!config.value?.flags.requests;
  const calOn = !!config.value?.flags.calendarExport;
  const feedOn = !!config.value?.flags.calendarFeed;
  const busy = days.filter((d) => d.items.length > 0);
  const visible = days.filter((d) => d.items.length > 0 || !!d.closure);
  return (
    <section class="f-section f-week" aria-labelledby="f-week-h">
      <div class="f-section__head">
        <h2 id="f-week-h">This week</h2>
        <span class="f-fine">{prettyDate(days[0].date, { weekday: false })} to {prettyDate(days[days.length - 1].date, { weekday: false })}</span>
      </div>
      {!visible.length && (
        <p class="f-muted f-card">No classes on the calendar this week. Enjoy the rest — we'll see you on the mats soon.</p>
      )}
      {visible.length > 0 && (
        <ol class="f-card f-week__list">
          {visible.map((d) => (
            <li class={`f-week__day ${d.today ? 'is-today' : ''}`} key={d.date}>
              <div class="f-week__date" aria-hidden="true">
                <strong>{d.today ? 'Today' : d.day}</strong>
                <span>{prettyDate(d.date, { weekday: false })}</span>
              </div>
              <span class="s-sr">{d.today ? 'Today, ' : ''}{prettyDate(d.date)}</span>
              <ul class="f-week__items">
                {d.closure ? (
                  <li key={`${d.date}-closed`}>
                    <div class="f-week__item f-week__item--closed" role="group" aria-label={`Studio closed: ${d.closure}`}>
                      <span class="f-week__what">
                        <strong>Studio closed</strong> · {d.closure}
                      </span>
                      <span class="f-pill">No class</span>
                    </div>
                  </li>
                ) : (
                  d.items.map((i) => {
                    const canTell = reqOn && i.kind === 'regular' && i.state === 'scheduled' && !!i.childId;
                    const body = (
                      <>
                        <span class="f-week__time">{i.time ?? ''}</span>
                        <span class="f-week__what">
                          <strong>{i.firstName}</strong> {KIND[i.kind]}{i.title}
                        </span>
                        {i.state !== 'scheduled' && <span class={`f-pill ${STATE[i.state].cls}`}>{STATE[i.state].label}</span>}
                      </>
                    );
                    return (
                      <li key={`${i.childId}-${i.classId}-${i.kind}`}>
                        {canTell ? (
                          <button class="f-week__item" aria-label={`${itemLabel(i)}. Tap if ${i.firstName} will miss it.`} onClick={() => (flow.value = { type: 'absence', childId: i.childId!, classId: i.classId, date: d.date })}>
                            {body}
                            <Icon name="chevron" size={18} class="f-week__chev" />
                          </button>
                        ) : (
                          <div class="f-week__item" aria-label={itemLabel(i)} role="group">
                            {body}
                          </div>
                        )}
                      </li>
                    );
                  })
                )}
              </ul>
            </li>
          ))}
        </ol>
      )}
      {calOn && busy.length > 0 && <CalendarButton days={days} />}
      {feedOn && (
        <p class="f-fine">
          Want your calendar to stay up to date?{' '}
          <button class="f-link" type="button" onClick={() => { tab.value = 'profile'; window.scrollTo(0, 0); }}>
            Manage private calendar link
          </button>
        </p>
      )}
      <p class="f-fine">
        {reqOn
          ? "Tap a class if someone will miss it. Make-ups and trials show here once you've asked."
          : 'All times are Hawaii time (HST). Studio closures are skipped automatically.'}
      </p>
    </section>
  );
}

/** Quick one-week .ics download built in the browser from the week the family already sees. */
function CalendarButton({ days }: { days: WeekDay[] }) {
  const add = () => {
    const ics = weekToIcs(days);
    if (!ics.count) return showToast('No upcoming classes to add this week.');
    const url = URL.createObjectURL(new Blob([ics.text], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = calendarFileName(days[0].date);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast(`Calendar file ready: ${ics.count} class${ics.count === 1 ? '' : 'es'}. Open it to add them.`);
  };
  return (
    <p class="f-week__cal">
      <button class="f-btn f-btn--soft" type="button" onClick={add}>
        <Icon name="calendar" size={18} /> Add this week to my calendar
      </button>
    </p>
  );
}

/** Mindful Ohana v1.1: signed, per-guardian, revocable .ics calendar link card on the Family tab. */
export function CalendarLinkCard() {
  const calOn = !!config.value?.flags.calendarFeed; // v1.14.98: its own flag (FAMILY_FLAG_CALENDAR_FEED)
  const [link, setLink] = useState<CalendarLinkResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!calOn) return;
    let alive = true;
    api.calendarLink()
      .then((res) => {
        if (alive) {
          setLink(res);
          setLoaded(true);
        }
      })
      .catch(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [calOn]);

  if (!calOn) return null;

  async function run(action: () => Promise<CalendarLinkResponse>, okMsg: string) {
    setBusy(true);
    try {
      const next = await action();
      setLink(next);
      showToast(okMsg);
    } catch (e) {
      showToast(e instanceof ApiError ? e.message : 'Could not update your calendar link right now.');
    } finally {
      setBusy(false);
    }
  }

  async function copyUrl(u: string) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(u);
        showToast('Calendar link copied.');
        return;
      }
    } catch {
      /* fallback below */
    }
    showToast('Select and copy the link shown above.');
  }

  return (
    <section class="f-card f-cal-sub" aria-labelledby="f-cal-sub-h">
      <h2 id="f-cal-sub-h">
        <Icon name="calendar" size={20} /> Private calendar link (.ics)
      </h2>
      <p class="f-muted">
        Subscribe in Apple Calendar or Google Calendar for your keiki's upcoming classes in Hawaii time (HST). Studio closures are skipped automatically.
      </p>
      {!loaded ? (
        <p class="f-fine">Checking your calendar link…</p>
      ) : link?.active && link.url ? (
        <>
          <code class="f-cal-sub__url" data-testid="calendar-link-url">{link.url}</code>
          <div class="f-cal-sub__actions">
            <button class="f-btn f-btn--soft" type="button" disabled={busy} onClick={() => copyUrl(link.url!)}>
              Copy link
            </button>
            <a class="f-btn f-btn--soft" href={link.path || link.url} download="mima-classes.ics">
              Download .ics
            </a>
          </div>
          <div class="f-cal-sub__actions">
            <button class="f-btn f-btn--small" type="button" disabled={busy} onClick={() => run(() => api.calendarLinkRotate(), 'New calendar link ready. Your old link no longer works.')}>
              Reset link
            </button>
            <button class="f-btn f-btn--small" type="button" disabled={busy} onClick={() => run(() => api.calendarLinkRevoke(), 'Calendar link turned off.')}>
              Turn off link
            </button>
          </div>
          <p class="f-fine">Keep this link private — it shows only your own keiki's upcoming classes. Resetting or turning it off stops old links right away.</p>
        </>
      ) : (
        <>
          <p class="f-fine">No calendar link is active yet. Create one whenever you'd like to subscribe.</p>
          <button class="f-btn f-btn--soft" type="button" disabled={busy} onClick={() => run(() => api.calendarLinkCreate(), 'Private calendar link ready.')}>
            <Icon name="calendar" size={18} /> Get private calendar link
          </button>
        </>
      )}
    </section>
  );
}

export function reachSentence(r: Reach): string {
  if (r.channel === 'email') return `You don't have a mobile number with us, so we'll email you at ${r.email}.`;
  if (r.channel === 'text') return `We'll text you at ${r.phone}${r.email ? `, and can email ${r.email}` : ''}.`;
  return 'We have no phone or email on file for you yet.';
}

/** Family tab: how the studio reaches this guardian, plain words, masked, strictly read-only (no edit form). */
export function ReachCard() {
  const r = home.value?.reach;
  if (!r) return null;
  const adminName = config.value?.studio.adminName ?? 'Renee';
  return (
    <section class="f-card f-reach" aria-labelledby="f-reach-h">
      <h2 id="f-reach-h">
        <Icon name={r.channel === 'text' ? 'phone' : 'mail'} size={20} /> How we reach you
      </h2>
      <p>{reachSentence(r)}</p>
      <p class="f-fine">
        To change your phone or email, ask {adminName} or a coach at the studio.
      </p>
    </section>
  );
}

/** Small line for the Requests tab and the email-only home. */
export function ReachLine() {
  const r = home.value?.reach;
  if (!r || r.channel !== 'email') return null;
  return (
    <p class="f-reachline">
      <Icon name="mail" size={18} /> Replies come by email to {r.email}.
    </p>
  );
}

const MONTH_KIND: Record<string, string> = { makeup: 'make-up', dropin: 'drop-in', trial: 'trial' };

/** Child screen: this month and last month as calendars. Present, missed and upcoming class days. */
export function MonthAttendance({ child, today }: { child: Child; today: string }) {
  if (!config.value?.flags.familyHome) return null;
  // Phase 8 robustness: without the Phase 9 attendance read, say so instead of two empty calendars.
  if (!child.history.length && !child.historyLive)
    return (
      <section class="f-card" aria-labelledby={`f-month-${child.id}`}>
        <h2 id={`f-month-${child.id}`}>Attendance by month</h2>
        <p class="f-muted">Day-by-day attendance is coming soon. {child.classes60 > 0 ? `${child.firstName} has been to ${child.classes60} class${child.classes60 === 1 ? '' : 'es'} in the last 60 days.` : ''}</p>
      </section>
    );
  const months = [today.slice(0, 7), addDays(today.slice(0, 7) + '-01', -1).slice(0, 7)];
  const byDate = new Map<string, boolean>();
  const unmarkedOn = new Set<string>(); // past class days nobody ticked: shown grey, never counted
  const kindOn = new Map<string, string>();
  for (const h of child.history)
    if (h.date <= today && h.unmarked) unmarkedOn.add(h.date);
    else if (h.date <= today) {
      byDate.set(h.date, (byDate.get(h.date) ?? false) || h.present);
      if (h.kind && h.present) kindOn.set(h.date, MONTH_KIND[h.kind]);
    }
  const classDays = new Set(child.enrollments.filter((e) => !e.pause).map((e) => e.day));
  const away = new Set((home.value?.week.days ?? []).filter((d) => d.items.some((i) => i.childId === child.id && i.state === 'absence')).map((d) => d.date));
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return (
    <section class="f-card" aria-labelledby={`f-month-${child.id}`}>
      <h2 id={`f-month-${child.id}`}>Attendance by month</h2>
      {child.historyLive && !child.history.length && (
        <p class="f-muted">No classes recorded yet in the last 90 days. Once {child.firstName} checks in, each class day will show up here.</p>
      )}
      <div class="f-months">
        {months.map((ym) => {
          const first = ym + '-01';
          const lead = new Date(first + 'T12:00:00Z').getUTCDay();
          const len = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
          const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: len }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)];
          while (cells.length % 7) cells.push(null);
          const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
          const title = new Date(first + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
          const inMonth = [...byDate.entries()].filter(([d]) => d.startsWith(ym));
          const present = inMonth.filter(([, p]) => p).length;
          return (
            <table class="f-month" key={ym}>
              <caption>
                {title} <span class="f-fine">· {present} class{present === 1 ? '' : 'es'}</span>
              </caption>
              <thead>
                <tr>
                  {DOW.map((d) => (
                    <th key={d} scope="col" abbr={d}>
                      {d.slice(0, 1)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weeks.map((wk, wi) => (
                  <tr key={wi}>
                    {wk.map((d, di) => {
                      if (!d) return <td key={di} />;
                      const was = byDate.get(d);
                      const unknown = was === undefined && unmarkedOn.has(d);
                      const upcoming = was === undefined && !unknown && d >= today && classDays.has(DOW[di]);
                      const isAway = was === undefined && !unknown && away.has(d);
                      const state = was === true ? 'is-in' : was === false ? 'is-out' : unknown ? 'is-unknown' : isAway ? 'is-away' : upcoming ? 'is-next' : '';
                      const kind = kindOn.get(d);
                      const label = `${prettyDate(d)}: ${was === true ? 'present' : was === false ? 'missed' : unknown ? 'not marked' : isAway ? 'away, coach knows' : upcoming ? 'class day' : 'no class'}${kind ? ` (${kind})` : ''}`;
                      return (
                        <td key={di} class={`${state}${kind ? ' is-extra' : ''}`.trim()} aria-label={label} title={label}>
                          <span>{Number(d.slice(8))}</span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          );
        })}
      </div>
      <p class="f-fine f-month__key">
        <span class="f-key is-in" /> present <span class="f-key is-out" /> missed <span class="f-key is-next" /> class day{unmarkedOn.size > 0 && <><span class="f-key is-unknown" /> not marked</>}{away.size > 0 && <><span class="f-key is-away" /> away (coach knows)</>}
        {kindOn.size > 0 && <><span class="f-key is-in is-extra" /> make-up, drop-in or trial</>}
      </p>
      {child.historyLive && <p class="f-fine">Last 90 days, from the studio's attendance sheet. Coaches mark attendance after class, so today shows up later.</p>}
    </section>
  );
}

/** Shown when the device goes offline; what's on screen stays readable. */
export function OfflineBanner() {
  if (online.value) return null;
  const reqOn = !!config.value?.flags.requests;
  return (
    <div class="f-offline" role="status">
      <span>{reqOn ? "You're offline. What you see may be out of date, and requests will wait until you're back." : "You're offline. What you see may be out of date."}</span>
      <button
        class="f-btn f-btn--small"
        type="button"
        onClick={async () => {
          try {
            await loadAll();
            online.value = true;
            showToast('Back online. Everything is up to date.');
          } catch {
            showToast("Still can't reach the studio.");
          }
        }}
      >
        Try again
      </button>
    </div>
  );
}

