// Contractor app part 3 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): read-only pay history across past months & weeks.
// Shows rolling 12-month and calendar-year totals, month-by-month breakdown (jumping straight into any month's Statement),
// and full Sunday–Saturday work weeks stitched across month boundaries. Read only: never pays, exports, sends or edits.
import { useEffect, useState } from 'preact/hooks';
import { STUDIO_TZ } from '../domain/dates';
import { dollars, hm, loadPayroll, payrollOpen } from '../state/payrollClock';
import { loadPayHistory, payHistory, payHistoryBusy, payHistoryError, payHistoryYear } from '../state/contractorPayHistory';

const monthName = (m: string) =>
  new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const shortDay = (ymd: string, withYear: boolean) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });

export function historyWeekLabel(start: string, end: string, currentYear: number): string {
  const sy = Number(start.slice(0, 4));
  const ey = Number(end.slice(0, 4));
  if (sy !== ey) return `${shortDay(start, true)} – ${shortDay(end, true)}`;
  return `${shortDay(start, false)} – ${shortDay(end, sy !== currentYear)}`;
}

const shiftWord = (n: number) => (n === 1 ? '1 shift' : `${n} shifts`);

export function ContractorPayHistoryTab() {
  const [groupBy, setGroupBy] = useState<'month' | 'week'>('month');
  const [showEmpty, setShowEmpty] = useState(false);
  const [showAllWeeks, setShowAllWeeks] = useState(false);

  useEffect(() => {
    void loadPayHistory(null);
  }, []);

  const h = payHistory.value;
  const busy = payHistoryBusy.value;
  const err = payHistoryError.value;
  const selectedYear = payHistoryYear.value;

  if (!h) {
    return (
      <div class="pay-history" data-testid="pay-history">
        {err ? (
          <div class="office__error" role="alert">
            {err}{' '}
            <button type="button" class="msg-btn msg-btn--ghost" onClick={() => void loadPayHistory(selectedYear)}>
              Try again
            </button>
          </div>
        ) : (
          <p class="payroll__hint">Loading pay history…</p>
        )}
      </div>
    );
  }

  const zone = (h.tz || STUDIO_TZ) === 'Pacific/Honolulu' ? 'HST' : h.tz || STUDIO_TZ;
  const hasRate = h.rate?.standardCents != null;
  const rangeLabel =
    h.year == null
      ? 'Last 12 months'
      : h.year === h.currentYear
        ? `${h.year} to date`
        : `${h.year}`;

  const activeMonths = h.months.filter((m) => m.shifts > 0 || m.notCounted > 0);
  const emptyMonthCount = h.months.length - activeMonths.length;
  const visibleMonths = showEmpty ? h.months : activeMonths;
  const visibleWeeks = showAllWeeks ? h.weeks : h.weeks.slice(0, 12);

  const openMonthStatement = async (month: string) => {
    payrollOpen.value = 'statement';
    await loadPayroll(month);
  };

  return (
    <div class="pay-history" data-testid="pay-history">
      <div class="chips no-print" role="radiogroup" aria-label="Time range">
        <button
          type="button"
          role="radio"
          aria-checked={h.year === null}
          class={`chip ${h.year === null ? 'chip--on' : ''}`}
          disabled={busy}
          onClick={() => {
            setShowAllWeeks(false);
            void loadPayHistory(null);
          }}
          data-testid="history-range-12m"
        >
          Last 12 months
        </button>
        {h.availableYears.map((yr) => (
          <button
            key={yr}
            type="button"
            role="radio"
            aria-checked={h.year === yr}
            class={`chip ${h.year === yr ? 'chip--on' : ''}`}
            disabled={busy}
            onClick={() => {
              setShowAllWeeks(false);
              void loadPayHistory(yr);
            }}
            data-testid={`history-range-${yr}`}
          >
            {yr === h.currentYear ? `${yr} to date` : String(yr)}
          </button>
        ))}
      </div>

      {err && (
        <div class="office__error" role="alert">
          {err}{' '}
          <button type="button" class="msg-btn msg-btn--ghost" onClick={() => void loadPayHistory(selectedYear)}>
            Try again
          </button>
        </div>
      )}

      <p class="statement__head">
        Pay history · <b>{rangeLabel}</b> · independent contractor
        {h.rate && (
          <>
            {' '}
            ·{' '}
            {hasRate
              ? `${dollars(h.rate.standardCents!)}/hr${h.rate.eventsCents != null ? `, events ${dollars(h.rate.eventsCents)}/hr` : ''}`
              : 'no rate (hours only)'}
          </>
        )}
      </p>

      <div class="payroll__sum" data-testid="history-totals">
        <div>
          <span>{rangeLabel} hours</span>
          <b>{hm(h.totals.roundedMinutes)}</b>
          <small class="pay-history__sub">{shiftWord(h.totals.shifts)}</small>
        </div>
        <div>
          <span>{rangeLabel} pay</span>
          <b>{hasRate || h.totals.payCents > 0 ? dollars(h.totals.payCents) : 'Hours only'}</b>
          {h.totals.eventMinutes > 0 && (
            <small class="pay-history__sub">
              Std {hm(h.totals.standardMinutes)} · Event {hm(h.totals.eventMinutes)}
            </small>
          )}
        </div>
        {h.year === null && h.ytd && (
          <div data-testid="history-ytd">
            <span>{h.ytd.year} to date</span>
            <b>{hasRate || h.ytd.payCents > 0 ? dollars(h.ytd.payCents) : `${hm(h.ytd.roundedMinutes)} h`}</b>
            <small class="pay-history__sub">
              {hm(h.ytd.roundedMinutes)} h · {shiftWord(h.ytd.shifts)}
            </small>
          </div>
        )}
      </div>

      {h.totals.notCounted > 0 && (
        <p class="payroll__hint payroll__hint--warn" data-testid="history-not-counted">
          {h.totals.notCounted === 1 ? '1 shift is' : `${h.totals.notCounted} shifts are`} open or needing a fix and left out of totals until fixed. Ask Gabe.
        </p>
      )}

      <div class="chips no-print" role="radiogroup" aria-label="Group pay history by">
        <button
          type="button"
          role="radio"
          aria-checked={groupBy === 'month'}
          class={`chip ${groupBy === 'month' ? 'chip--on' : ''}`}
          onClick={() => setGroupBy('month')}
          data-testid="history-by-month"
        >
          By month
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={groupBy === 'week'}
          class={`chip ${groupBy === 'week' ? 'chip--on' : ''}`}
          onClick={() => setGroupBy('week')}
          data-testid="history-by-week"
        >
          By week ({h.weeks.length})
        </button>
      </div>

      {groupBy === 'month' && (
        <section class="pay-history__section" data-testid="history-months">
          {visibleMonths.length === 0 ? (
            <p class="payroll__hint">No clocked shifts in {rangeLabel.toLowerCase()}.</p>
          ) : (
            <ul class="pay-history__list">
              {visibleMonths.map((m) => (
                <li key={m.month} class="pay-history__row" data-testid={`history-month-${m.month}`}>
                  <div class="pay-history__main">
                    <b>{monthName(m.month)}</b>
                    <span class="pay-history__meta">
                      {shiftWord(m.shifts)}
                      {m.eventMinutes > 0 ? ` · incl. ${hm(m.eventMinutes)} Event` : ''}
                      {m.notCounted > 0 ? (
                        <span class="statement__nc">
                          {' '}
                          · {m.notCounted} not counted
                        </span>
                      ) : null}
                    </span>
                  </div>
                  <div class="pay-history__right">
                    <span class="pay-history__nums">
                      <b>{hm(m.roundedMinutes)} h</b>
                      <span>{hasRate || m.payCents > 0 ? dollars(m.payCents) : '—'}</span>
                    </span>
                    <button
                      type="button"
                      class="msg-btn msg-btn--ghost pay-history__open no-print"
                      onClick={() => void openMonthStatement(m.month)}
                      data-testid={`history-open-${m.month}`}
                    >
                      Statement
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {emptyMonthCount > 0 && (
            <button
              type="button"
              class="msg-btn msg-btn--ghost pay-history__more no-print"
              onClick={() => setShowEmpty((v) => !v)}
              data-testid="history-toggle-empty"
            >
              {showEmpty ? 'Hide empty months' : `Show ${emptyMonthCount} empty ${emptyMonthCount === 1 ? 'month' : 'months'}`}
            </button>
          )}
        </section>
      )}

      {groupBy === 'week' && (
        <section class="pay-history__section" data-testid="history-weeks">
          {visibleWeeks.length === 0 ? (
            <p class="payroll__hint">No clocked shifts in {rangeLabel.toLowerCase()}.</p>
          ) : (
            <ul class="pay-history__list">
              {visibleWeeks.map((w) => (
                <li key={w.start} class="pay-history__row" data-testid={`history-week-${w.start}`}>
                  <div class="pay-history__main">
                    <b>{historyWeekLabel(w.start, w.end, h.currentYear)}</b>
                    <span class="pay-history__meta">
                      {shiftWord(w.shifts)}
                      {w.eventMinutes > 0 ? ` · incl. ${hm(w.eventMinutes)} Event` : ''}
                      {w.notCounted > 0 ? (
                        <span class="statement__nc">
                          {' '}
                          · {w.notCounted} not counted
                        </span>
                      ) : null}
                      {w.partial ? ' · partial window' : ''}
                    </span>
                  </div>
                  <div class="pay-history__right">
                    <span class="pay-history__nums">
                      <b>{hm(w.roundedMinutes)} h</b>
                      <span>{hasRate || w.payCents > 0 ? dollars(w.payCents) : '—'}</span>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {h.weeks.length > 12 && !showAllWeeks && (
            <button
              type="button"
              class="msg-btn msg-btn--ghost pay-history__more no-print"
              onClick={() => setShowAllWeeks(true)}
              data-testid="history-more-weeks"
            >
              Show all {h.weeks.length} weeks
            </button>
          )}
        </section>
      )}

      <p class="payroll__hint">
        Work weeks run Sunday to Saturday ({zone}). This is a read-only record of your clocked time, not a payment or a 1099 tax form. As an independent contractor you handle your own GE and income taxes. Something wrong? Ask Gabe.
      </p>
    </div>
  );
}
