// Mindful Ohana — Read-only Upcoming Studio Events & Closures Calendar (FAMILY_FLAG_STUDIO_CALENDAR).
// Shown on the Schedule tab only when config.flags.studioCalendar is ON; renders nothing and makes zero API calls when OFF.
// Strictly read-only: no RSVP writes, no forms, no outbound links, no other families' names or attendee counts, iPadOS 15 Safari safe.
import { useEffect, useState } from 'preact/hooks';
import { api, type StudioCalendarItem, type StudioCalendarKind, type StudioCalendarResponse } from './api';
import { prettyDate } from './domain';
import { config } from './store';

type FilterKind = 'all' | 'event' | 'closure';

const KIND_LABEL: Record<StudioCalendarKind, string> = {
  closure: 'Studio closed',
  open_mat: 'Open mat',
  belt_test: 'Belt test',
  potluck: 'Potluck',
  tournament: 'Tournament',
  seminar: 'Seminar',
  other: 'Studio event',
};

function fmt24Time(t: string): string {
  const parts = t.split(':');
  const h = Number(parts[0]);
  const m = Number(parts[1] || 0);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return t;
  const hr = ((h + 11) % 12) + 1;
  return `${hr}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

function monthShort(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] || '';
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

function itemKey(item: StudioCalendarItem): string {
  return `${item.id}-${item.date}`;
}

export function StudioCalendar() {
  const enabled = !!config.value?.flags.studioCalendar;
  const [data, setData] = useState<StudioCalendarResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<FilterKind>('all');

  useEffect(() => {
    if (!enabled) {
      setData(null);
      setFailed(false);
      return;
    }
    let alive = true;
    setData(null);
    setFailed(false);
    setFilter('all');
    api
      .studioCalendar()
      .then((res) => {
        if (alive) setData(res);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [enabled]);

  if (!enabled) return null;

  if (failed) {
    return (
      <section class="f-card f-scal" aria-labelledby="f-scal-title">
        <h2 id="f-scal-title">Upcoming events &amp; closures</h2>
        <p class="f-muted">Studio events and closures could not be loaded right now. Check back in a moment.</p>
      </section>
    );
  }

  if (!data) {
    return (
      <section class="f-card f-scal" aria-labelledby="f-scal-title">
        <h2 id="f-scal-title">Upcoming events &amp; closures</h2>
        <p class="f-muted">Loading upcoming studio dates…</p>
      </section>
    );
  }

  const visible = filter === 'all' ? data.items : data.items.filter((item) => item.category === filter);

  return (
    <section class="f-card f-scal" aria-labelledby="f-scal-title">
      <div class="f-scal__head">
        <div>
          <h2 id="f-scal-title">Upcoming events &amp; closures</h2>
          <p class="f-fine">Next {data.windowDays} days · Kihei studio</p>
        </div>
        {data.summary.total > 0 && (
          <div class="f-scal__filters" role="group" aria-label="Filter studio calendar">
            <button
              type="button"
              class={`f-chip f-scal__chip ${filter === 'all' ? 'is-on' : ''}`}
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
            >
              All ({data.summary.total})
            </button>
            <button
              type="button"
              class={`f-chip f-scal__chip ${filter === 'event' ? 'is-on' : ''}`}
              aria-pressed={filter === 'event'}
              onClick={() => setFilter('event')}
            >
              Events ({data.summary.events})
            </button>
            <button
              type="button"
              class={`f-chip f-scal__chip ${filter === 'closure' ? 'is-on' : ''}`}
              aria-pressed={filter === 'closure'}
              onClick={() => setFilter('closure')}
            >
              Closures ({data.summary.closures})
            </button>
          </div>
        )}
      </div>

      {data.items.length === 0 ? (
        <p class="f-muted">
          No upcoming studio events or closures in the next {data.windowDays} days. Regular classes are running as scheduled.
        </p>
      ) : visible.length === 0 ? (
        <p class="f-muted">
          {filter === 'event'
            ? `No upcoming studio events on the calendar in the next ${data.windowDays} days.`
            : `No studio closures scheduled in the next ${data.windowDays} days.`}
        </p>
      ) : (
        <ol class="f-scal__list">
          {visible.map((item) => {
            const isClosure = item.category === 'closure';
            const timeLabel = item.time ? `${fmt24Time(item.time)}${item.endTime ? `–${fmt24Time(item.endTime)}` : ''}` : null;
            return (
              <li
                key={itemKey(item)}
                class={`f-scal__item ${isClosure ? 'f-scal__item--closure' : ''}`}
              >
                <div class="f-scal__date" aria-hidden="true">
                  <span>{monthShort(item.date)}</span>
                  <strong>{item.date.slice(8)}</strong>
                </div>
                <div class="f-scal__body">
                  <div class="f-scal__top">
                    <strong>{item.title}</strong>
                    <span class={`f-pill ${isClosure ? 'f-pill--amber' : 'f-pill--blue'}`}>
                      {KIND_LABEL[item.kind] || 'Studio event'}
                    </span>
                  </div>
                  <p class="f-muted f-scal__meta">
                    {prettyDate(item.date)}
                    {timeLabel ? ` · ${timeLabel}` : ''}
                    {!isClosure && item.place ? ` · ${item.place}` : ''}
                  </p>
                  {isClosure ? (
                    <p class="f-fine">
                      {item.affectedChildren.length > 0
                        ? `No regular class for ${joinNames(item.affectedChildren)}.`
                        : item.details || 'Studio closed — no regular classes.'}
                    </p>
                  ) : (
                    <>
                      {(item.forChildren.length > 0 || item.ages) && (
                        <p class="f-fine">
                          {item.forChildren.length > 0 ? `For ${joinNames(item.forChildren)}` : ''}
                          {item.forChildren.length > 0 && item.ages ? ' · ' : ''}
                          {item.ages || ''}
                        </p>
                      )}
                      {item.details && <p class="f-fine">{item.details}</p>}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
