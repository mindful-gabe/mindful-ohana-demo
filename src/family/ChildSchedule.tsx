// Mindful Ohana (v1.14.114, FAMILY_FLAG_CHILD_SCHEDULE: TEST on, LIVE off): one child's class schedule on the child screen.
// Read only: the regular weekly classes, then the next 4 weeks date by date (studio closures, pauses, and classes already marked).
// Nothing here books, texts or emails anyone.
import { useEffect, useState } from 'preact/hooks';
import { api, type ChildSchedule as Sched, type WeekState } from './api';
import { prettyDate } from './domain';
import { config } from './store';

const STATE: Record<WeekState, { label: string; cls: string } | null> = {
  scheduled: null,
  present: { label: 'Came', cls: 'f-pill--green' },
  missed: { label: 'Missed', cls: 'f-pill--amber' },
  absence: { label: 'Away (told us)', cls: 'f-pill--amber' },
  requested: { label: 'Asked', cls: 'f-pill--blue' },
  confirmed: { label: 'Booked', cls: 'f-pill--blue' },
  paused: { label: 'Paused', cls: 'f-pill--amber' },
};
const DAY_LONG: Record<string, string> = { Mon: 'Mondays', Tue: 'Tuesdays', Wed: 'Wednesdays', Thu: 'Thursdays', Fri: 'Fridays', Sat: 'Saturdays', Sun: 'Sundays' };

export function ChildSchedule({ childId, firstName }: { childId: string; firstName: string }) {
  const on = !!config.value?.flags.childSchedule;
  const [data, setData] = useState<Sched | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    setData(null);
    setFailed(false);
    api.childSchedule(childId).then((d) => alive && setData(d)).catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [childId, on]);
  if (!on) return null;
  const days = data ? (all ? data.upcoming : data.upcoming.slice(0, 7)) : [];
  return (
    <section class="f-card f-sched" aria-labelledby={`f-sched-${childId}`} data-testid="child-schedule">
      <h2 id={`f-sched-${childId}`}>{firstName}'s schedule</h2>
      {!data && !failed && <p class="f-fine">Loading the schedule…</p>}
      {failed && <p class="f-muted">The schedule didn't load. Pull down to refresh, or check again in a moment.</p>}
      {data && (
        <>
          {data.weekly.length === 0 ? (
            <p class="f-muted">No regular class yet.</p>
          ) : (
            <ul class="f-sched__weekly" aria-label="Regular classes">
              {data.weekly.map((w) => (
                <li key={w.classId}>
                  <strong>{w.day ? DAY_LONG[w.day] ?? w.day : 'Class'}{w.time ? ` · ${w.time}` : ''}</strong>
                  <span>{w.title}</span>
                  {w.startsOn && <span class="f-pill f-pill--blue">Starts {prettyDate(w.startsOn, { weekday: false })}</span>}
                  {w.pause && <span class="f-pill f-pill--amber">Paused{w.pause.start ? ` from ${prettyDate(w.pause.start, { weekday: false })}` : ''}{w.pause.end ? ` to ${prettyDate(w.pause.end, { weekday: false })}` : ''}</span>}
                  {w.endsOn && <span class="f-pill">Last class {prettyDate(w.endsOn, { weekday: false })}</span>}
                </li>
              ))}
            </ul>
          )}
          {data.next && <p class="f-sched__next" data-testid="child-schedule-next">Next class: <strong>{data.next.date === data.today ? 'Today' : prettyDate(data.next.date)}</strong>{data.next.time ? ` · ${data.next.time}` : ''} · {data.next.title}</p>}
          <h3 class="f-sched__h">Next 4 weeks</h3>
          {data.upcoming.length === 0 ? (
            <p class="f-muted">No classes on the calendar in the next 4 weeks.</p>
          ) : (
            <ol class="f-sched__days">
              {days.map((d) => (
                <li key={d.date} class={d.today ? 'is-today' : ''}>
                  <span class="f-sched__date">{d.today ? 'Today' : prettyDate(d.date)}</span>
                  {d.closure ? (
                    <span class="f-sched__what"><strong>Studio closed</strong> · {d.closure}</span>
                  ) : (
                    d.items.map((i) => (
                      <span class="f-sched__what" key={`${d.date}-${i.classId}`}>
                        {i.time ? `${i.time} · ` : ''}{i.title}
                        {STATE[i.state] && <span class={`f-pill ${STATE[i.state]!.cls}`}>{STATE[i.state]!.label}</span>}
                      </span>
                    ))
                  )}
                </li>
              ))}
            </ol>
          )}
          {data.upcoming.length > 7 && (
            <button type="button" class="f-link" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${data.upcoming.length} days`}</button>
          )}
          <p class="f-fine">Hawaii time. Studio closures are skipped. To change a class, ask {config.value?.studio.adminName ?? 'Renee'} or a coach.</p>
        </>
      )}
    </section>
  );
}
