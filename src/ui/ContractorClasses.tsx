// Contractor app part 4 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): a coach's or assistant's own upcoming classes,
// regular weekly schedule, and profile card (photo, belt, "Coach since …").
// Strictly READ ONLY: never writes Airtable or Blobs, never sends messages, and shows only the signed-in coach's own classes.
import { useEffect, useState } from 'preact/hooks';
import type { ContractorClassState } from '../api';
import { STUDIO_TZ } from '../domain/dates';
import { monthYear, tenureOf } from '../domain/tenure';
import {
  contractorClasses,
  contractorClassesBusy,
  contractorClassesError,
  loadContractorClasses,
  timeOffDraftDate,
} from '../state/contractorClasses';
import { hm, payrollOpen } from '../state/payrollClock';
import { BeltBar } from './BeltBar';
import { PhotoImg } from './Photo';

const INITIAL_UPCOMING_DAYS = 6;

const classWord = (n: number) => (n === 1 ? '1 class' : `${n} classes`);

const shortDate = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

const monthDay = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/**
 * Staff tenure line:
 * - 1+ year: "Coach since 2023 (3 yrs, 5 mos)"
 * - Under 1 year: "Coach since Aug 2026 (3 mos)"
 * - First week: "New coach" (or "New assistant" for assistants)
 * - Unknown start: null (never made up)
 */
export function coachSinceLine(start: string | null | undefined, today: string, title?: string | null): string | null {
  const t = tenureOf(start, today);
  if (!t || !start) return null;
  const isAssistant = /assist/i.test(title || '');
  const roleWord = isAssistant ? 'Assistant' : 'Coach';
  if (t.days < 7) return isAssistant ? 'New assistant' : 'New coach';
  const y = Math.floor(t.months / 12);
  const m = t.months % 12;
  if (y === 0) {
    const sub = m > 0 ? `${m} ${m === 1 ? 'mo' : 'mos'}` : '< 1 mo';
    return `${roleWord} since ${monthYear(start)} (${sub})`;
  }
  const parts = [`${y} ${y === 1 ? 'yr' : 'yrs'}`, m ? `${m} ${m === 1 ? 'mo' : 'mos'}` : ''].filter(Boolean);
  return `${roleWord} since ${start.slice(0, 4)} (${parts.join(', ')})`;
}

function roleBadgeText(role: string): string {
  const r = role.trim();
  if (/head\s*coach/i.test(r)) return 'Head Coach';
  if (/junior\s*assistant/i.test(r)) return 'Jr Assistant';
  if (/assistant\s*coach/i.test(r)) return 'Assistant Coach';
  if (/assist/i.test(r)) return 'Assistant';
  return r || 'Coach';
}

function stateBadge(state: ContractorClassState): { label: string; cls: string } | null {
  if (state === 'time_off') return { label: 'Time off', cls: 'cclasses__badge--timeoff' };
  if (state === 'closed') return { label: 'Studio closed', cls: 'cclasses__badge--closed' };
  if (state === 'paused') return { label: 'Paused', cls: 'cclasses__badge--paused' };
  return null;
}

export function ContractorClassesTab() {
  const [view, setView] = useState<'upcoming' | 'weekly'>('upcoming');
  const [showAllDays, setShowAllDays] = useState(false);

  useEffect(() => {
    void loadContractorClasses();
  }, []);

  const data = contractorClasses.value;
  const busy = contractorClassesBusy.value;
  const err = contractorClassesError.value;

  if (!data) {
    return (
      <div class="cclasses" data-testid="contractor-classes">
        {err ? (
          <div class="office__error" role="alert">
            {err}{' '}
            <button type="button" class="msg-btn msg-btn--ghost cclasses__retry" onClick={() => void loadContractorClasses()}>
              Try again
            </button>
          </div>
        ) : (
          <p class="payroll__hint">{busy ? 'Loading your upcoming classes…' : 'Loading…'}</p>
        )}
      </div>
    );
  }

  const zone = (data.tz || STUDIO_TZ) === 'Pacific/Honolulu' ? 'HST' : data.tz || STUDIO_TZ;
  const since = coachSinceLine(data.profile.startedOn, data.today, data.profile.title);
  const visibleDays = showAllDays ? data.upcoming : data.upcoming.slice(0, INITIAL_UPCOMING_DAYS);
  const hiddenDays = Math.max(0, data.upcoming.length - visibleDays.length);

  const openTimeOffForDate = (date: string) => {
    timeOffDraftDate.value = date;
    payrollOpen.value = 'timeoff';
  };

  const exceptions: string[] = [];
  if (data.summary.timeOffAffectedClasses > 0) exceptions.push(`${data.summary.timeOffAffectedClasses} time off`);
  if (data.summary.closedClasses > 0) exceptions.push(`${data.summary.closedClasses} studio closed`);

  return (
    <div class="cclasses" data-testid="contractor-classes">
      {err && (
        <div class="office__error" role="alert">
          {err}{' '}
          <button type="button" class="msg-btn msg-btn--ghost cclasses__retry" onClick={() => void loadContractorClasses()}>
            Try again
          </button>
        </div>
      )}

      <section class="cclasses__profile" data-testid="cclasses-profile">
        <PhotoImg photos={data.profile.photos} name={data.profile.name} class="cclasses__photo" />
        <div class="cclasses__profile-text">
          <div class="cclasses__profile-head">
            <h3 class="cclasses__name">{data.profile.name}</h3>
            <span class="cclasses__role-pill">{roleBadgeText(data.profile.title)}</span>
          </div>
          {data.profile.rank && <BeltBar rank={data.profile.rank} class="cclasses__belt" />}
          {since && <p class="cclasses__since" data-testid="cclasses-since">{since}</p>}
        </div>
      </section>

      {!data.matched ? (
        <div class="cclasses__notice" data-testid="cclasses-unmatched">
          <b>Your coaching schedule isn&apos;t linked yet.</b>
          <p class="payroll__hint">Ask Gabe to link your staff profile or check your coaching enrollments in Airtable.</p>
        </div>
      ) : data.nextClass ? (
        <section class="cclasses__next" data-testid="cclasses-next">
          <div class="cclasses__next-eyebrow">
            <span>Next class</span>
            <span class="cclasses__next-when">
              {data.nextClass.isToday ? 'Today' : data.nextClass.isTomorrow ? 'Tomorrow' : shortDate(data.nextClass.date)}
            </span>
          </div>
          <div class="cclasses__next-title">{data.nextClass.label}</div>
          <div class="cclasses__next-meta">
            <span>
              {data.nextClass.timeText ? `${data.nextClass.timeText} ${zone}` : zone} · {data.nextClass.durationMinutes} min
            </span>
            <span class="cclasses__pill cclasses__pill--light">{roleBadgeText(data.nextClass.role)}</span>
            {data.nextClass.source === 'cover' && <span class="cclasses__pill cclasses__pill--cover">Cover</span>}
          </div>
        </section>
      ) : (
        <div class="cclasses__notice" data-testid="cclasses-empty">
          <b>No scheduled classes in the next 4 weeks.</b>
          <p class="payroll__hint">Check your regular weekly schedule below or ask Gabe if a class is missing.</p>
        </div>
      )}

      <div class="payroll__sum cclasses__sum" data-testid="cclasses-summary">
        <div>
          <span>This week</span>
          <b>{classWord(data.summary.thisWeekClasses)}</b>
          <small class="pay-history__sub">{hm(data.summary.thisWeekMinutes)} h left</small>
        </div>
        <div>
          <span>Next 4 weeks</span>
          <b>{classWord(data.summary.next4WeeksClasses)}</b>
          <small class="pay-history__sub">{hm(data.summary.next4WeeksMinutes)} h scheduled</small>
        </div>
        <div>
          <span>Regular week</span>
          <b>{data.summary.weeklyClasses} / wk</b>
          <small class="pay-history__sub">
            {hm(data.summary.weeklyMinutes)} h{exceptions.length > 0 ? ` · ${exceptions.join(' · ')}` : ''}
          </small>
        </div>
      </div>

      <div class="chips no-print" role="radiogroup" aria-label="Schedule view">
        <button
          type="button"
          role="radio"
          aria-checked={view === 'upcoming'}
          class={`chip cclasses__chip ${view === 'upcoming' ? 'chip--on' : ''}`}
          onClick={() => setView('upcoming')}
          data-testid="cclasses-view-upcoming"
        >
          Upcoming (4 weeks)
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={view === 'weekly'}
          class={`chip cclasses__chip ${view === 'weekly' ? 'chip--on' : ''}`}
          onClick={() => setView('weekly')}
          data-testid="cclasses-view-weekly"
        >
          Regular week ({data.weekly.length})
        </button>
      </div>

      {view === 'upcoming' && (
        <section class="cclasses__section" data-testid="cclasses-upcoming">
          {visibleDays.length === 0 ? (
            <p class="payroll__hint">No upcoming class dates in the next {data.days} days.</p>
          ) : (
            <ul class="cclasses__days">
              {visibleDays.map((d) => {
                const dayTitle = d.isToday
                  ? `Today · ${shortDate(d.date)}`
                  : d.isTomorrow
                    ? `Tomorrow · ${shortDate(d.date)}`
                    : shortDate(d.date);
                const hasScheduled = d.items.some((it) => it.state === 'scheduled');
                return (
                  <li key={d.date} class={`cclasses__day ${d.isToday ? 'cclasses__day--today' : ''}`} data-testid={`cclasses-day-${d.date}`}>
                    <div class="cclasses__day-head">
                      <div class="cclasses__day-labels">
                        <b>{dayTitle}</b>
                        {d.closure && <span class="cclasses__badge cclasses__badge--closed">Studio closed · {d.closure}</span>}
                        {!d.closure && d.timeOff && <span class="cclasses__badge cclasses__badge--timeoff">Time off noted</span>}
                      </div>
                      {hasScheduled && (
                        <button
                          type="button"
                          class="msg-btn msg-btn--ghost cclasses__timeoff-btn no-print"
                          onClick={() => openTimeOffForDate(d.date)}
                          data-testid={`cclasses-timeoff-${d.date}`}
                        >
                          Note time off
                        </button>
                      )}
                    </div>
                    <ul class="cclasses__items">
                      {d.items.map((it) => {
                        const badge = stateBadge(it.state);
                        return (
                          <li
                            key={`${d.date}-${it.classId}`}
                            class={`cclasses__item cclasses__item--${it.state}`}
                            data-testid={`cclasses-item-${d.date}-${it.classId}`}
                          >
                            <div class="cclasses__item-main">
                              <span class="cclasses__item-time">{it.timeText ?? '—'}</span>
                              <div class="cclasses__item-info">
                                <b>{it.label}</b>
                                <span class="cclasses__item-sub">
                                  {it.durationMinutes} min
                                  {it.state === 'time_off' && it.timeOffNote ? ` · ${it.timeOffNote}` : ''}
                                  {it.state === 'closed' && it.closureTitle ? ` · ${it.closureTitle}` : ''}
                                </span>
                              </div>
                            </div>
                            <div class="cclasses__item-badges">
                              <span class="cclasses__pill">{roleBadgeText(it.role)}</span>
                              {it.source === 'cover' && <span class="cclasses__pill cclasses__pill--cover">Cover</span>}
                              {badge && <span class={`cclasses__badge ${badge.cls}`}>{badge.label}</span>}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}
          {hiddenDays > 0 && (
            <button
              type="button"
              class="msg-btn msg-btn--ghost cclasses__more no-print"
              onClick={() => setShowAllDays(true)}
              data-testid="cclasses-show-all"
            >
              Show all {data.upcoming.length} class days
            </button>
          )}
        </section>
      )}

      {view === 'weekly' && (
        <section class="cclasses__section" data-testid="cclasses-weekly">
          {data.weekly.length === 0 ? (
            <p class="payroll__hint">No regular weekly classes on file.</p>
          ) : (
            <ul class="cclasses__weekly-list">
              {data.weekly.map((w) => {
                const notes: string[] = [];
                if (w.firstDay && w.firstDay > data.today) notes.push(`Starts ${monthDay(w.firstDay)}`);
                if (w.lastDay) notes.push(`Ends ${monthDay(w.lastDay)}`);
                if (w.pauseStarts || w.pauseEnds) {
                  notes.push(
                    w.pauseStarts && w.pauseEnds
                      ? `Paused ${monthDay(w.pauseStarts)} – ${monthDay(w.pauseEnds)}`
                      : w.pauseEnds
                        ? `Back ${monthDay(w.pauseEnds)}`
                        : `Paused after ${monthDay(w.pauseStarts!)}`
                  );
                }
                return (
                  <li key={`${w.classId}-${w.weekday}`} class="cclasses__weekly-row" data-testid={`cclasses-weekly-${w.classId}`}>
                    <div class="cclasses__item-main">
                      <span class="cclasses__weekly-day">{w.day}</span>
                      <div class="cclasses__item-info">
                        <b>{w.label}</b>
                        <span class="cclasses__item-sub">
                          {w.timeText ? `${w.timeText} ${zone}` : zone} · {w.durationMinutes} min
                          {notes.length > 0 ? ` · ${notes.join(' · ')}` : ''}
                        </span>
                      </div>
                    </div>
                    <span class="cclasses__pill">{roleBadgeText(w.role)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {data.closuresInWindow.length > 0 && (
        <section class="cclasses__closures" data-testid="cclasses-closures">
          <b>Studio closures in the next 4 weeks</b>
          <ul>
            {data.closuresInWindow.map((c) => (
              <li key={c.date}>
                <span>{shortDate(c.date)}</span> — {c.title}
              </li>
            ))}
          </ul>
        </section>
      )}

      <p class="payroll__hint">
        Your own coaching and assisting schedule ({zone}). Read only — nothing here changes classes or sends messages. Need cover? Tap Note time off and let Gabe know.
      </p>
    </div>
  );
}
