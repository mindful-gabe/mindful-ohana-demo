// Mindful Ohana — Read-only Belt & Promotion Journey + Upcoming Belt Tests (FAMILY_FLAG_BELT_JOURNEY).
// Shown on ChildScreen only when config.flags.beltJourney is on; renders nothing and makes zero requests when off.
// Strictly read-only: no writes, no RSVP buttons, no public links, no other families' data, iPadOS 15 Safari safe.
import { useEffect, useState } from 'preact/hooks';
import { api, type ChildPromotionsResponse } from './api';
import { prettyDate } from './domain';
import { config } from './store';

function prettyFullDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function fmt24Time(t: string): string {
  const parts = t.split(':');
  const h = Number(parts[0]);
  const m = Number(parts[1] || 0);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return t;
  const hr = ((h + 11) % 12) + 1;
  return `${hr}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

export function BeltJourney({ childId }: { childId: string }) {
  const enabled = !!config.value?.flags.beltJourney;
  const [data, setData] = useState<ChildPromotionsResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setData(null);
      setFailed(false);
      return;
    }
    let alive = true;
    setData(null);
    setFailed(false);
    api
      .childPromotions(childId)
      .then((res) => {
        if (alive) setData(res);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [enabled, childId]);

  if (!enabled) return null;
  if (failed) {
    return (
      <section class="f-card f-journey" aria-labelledby={`f-journey-${childId}`}>
        <h2 id={`f-journey-${childId}`}>Belt &amp; promotion journey</h2>
        <p class="f-muted">Promotion details could not be loaded right now. Check back in a moment.</p>
      </section>
    );
  }
  if (!data) {
    return (
      <section class="f-card f-journey" aria-labelledby={`f-journey-${childId}`}>
        <h2 id={`f-journey-${childId}`}>Belt &amp; promotion journey</h2>
        <p class="f-muted">Loading promotion journey…</p>
      </section>
    );
  }

  const { readiness, promotions, awards, upcomingBeltTests } = data;
  const readinessPill =
    readiness.meetsAttendanceRule === true
      ? { label: `On track · ${readiness.percent60}% (60 days)`, cls: 'f-pill--green' }
      : readiness.meetsAttendanceRule === false
        ? { label: `${readiness.percent60}% (60 days · ${readiness.thresholdPercent}% goal)`, cls: 'f-pill--amber' }
        : { label: `${readiness.classes60} classes (60 days)`, cls: 'f-pill--blue' };

  return (
    <section class="f-card f-journey" aria-labelledby={`f-journey-${childId}`}>
      <div class="f-journey__head">
        <h2 id={`f-journey-${childId}`}>Belt &amp; promotion journey</h2>
        <span class={`f-pill ${readinessPill.cls}`}>{readinessPill.label}</span>
      </div>
      {readiness.lastPromotionDate && (
        <p class="f-muted">Last promoted {prettyFullDate(readiness.lastPromotionDate)}</p>
      )}
      <p class="f-fine">{readiness.note}</p>

      <div class="f-journey__block">
        <h3>Upcoming belt tests</h3>
        {upcomingBeltTests.length === 0 ? (
          <p class="f-muted">
            No belt test date is on the studio calendar yet. Stripes are awarded in regular classes — we&apos;ll share dates here as soon as they&apos;re scheduled.
          </p>
        ) : (
          <ol class="f-journey__list">
            {upcomingBeltTests.map((ev) => (
              <li class="f-journey__event" key={`${ev.date}-${ev.title}`}>
                <div>
                  <strong>{ev.title}</strong>
                  <span class="f-muted">
                    {prettyDate(ev.date)}
                    {ev.time ? ` · ${fmt24Time(ev.time)}${ev.endTime ? `–${fmt24Time(ev.endTime)}` : ''}` : ''}
                    {ev.place ? ` · ${ev.place}` : ''}
                  </span>
                  {ev.details && <span class="f-fine">{ev.details}</span>}
                </div>
                {ev.ages && <span class="f-pill">{ev.ages}</span>}
              </li>
            ))}
          </ol>
        )}
      </div>

      <div class="f-journey__block">
        <h3>Promotion history</h3>
        {promotions.length === 0 ? (
          <p class="f-muted">No past promotions are recorded yet. Every belt journey starts with showing up!</p>
        ) : (
          <ol class="f-journey__timeline">
            {promotions.map((p) => (
              <li class="f-journey__step" key={`${p.date}-${p.rank}`}>
                <strong>{p.rank}</strong>
                <span class="f-muted">{prettyFullDate(p.date)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>

      {awards.length > 0 && (
        <div class="f-journey__block">
          <h3>Honors &amp; awards</h3>
          <ul class="f-journey__awards">
            {awards.map((a, idx) => (
              <li key={`${a.title}-${a.date || idx}`}>
                <strong>{a.title}</strong>
                {a.date && <span class="f-muted"> · {prettyFullDate(a.date)}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
