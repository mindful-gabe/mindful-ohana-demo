// v1.9.5 (Gabe, Nov 18 2026): Office "Today" home for Renee (MIMA_OFFICE_TODAY). One screen; each card opens the
// screen that already exists for it. READ only: no new actions here (the linked screens keep their own safe actions).
import { useEffect } from 'preact/hooks';
import { sortedRoster } from '../domain/roster';
import { classSummaries, lostSummary, missedTwoPlus, onboardingThisWeek, reviewCounts, trialsThisWeek, weekOf } from '../domain/officeHome';
import { formatFull, formatMonthDay } from '../domain/dates';
import { relDay } from '../domain/pipeline';
import { activeClassId, classes, rows, selectedDate } from '../state/store';
import { officeData, officeOpen, officeStatus, officeTab, officeLeave } from '../state/office';
import { messages } from '../state/messages';
import { loadRetention, retentionError, retentionLoading, openConcernCount, retentionRows, retentionStudents } from '../state/retention';
import { loadLostItems, lostItems } from '../state/lostFound';
import { loadMemberships, membershipAttention, membershipsError, membershipsView } from '../state/memberships';
import { openMessages } from './Messages';
import { loadWalkIns, openWalkIns, followupWalkIns, walkInsData, walkInsError } from '../state/walkIns';
import { SUGGESTION_LABEL } from '../domain/walkIns';

const SHOW = 6;

export function OfficeHome() {
  const st = officeStatus.value;
  useEffect(() => {
    if (st?.retention) void loadRetention();
    if (st?.lostFound) void loadLostItems();
    if (st?.memberships) void loadMemberships();
    if (st?.walkIns) void loadWalkIns();
  }, []);
  const d = officeData.value;
  const today = d?.today ?? selectedDate.value;
  const day = selectedDate.value;
  // v1.14.52 (CALAHR round 4, item 9): the same rows as the class tabs (visible, one card per student), so the numbers match.
  const cls = classSummaries(sortedRoster(rows.value), classes.value);
  const totals = cls.reduce((s, c) => ({ enrolled: s.enrolled + c.enrolled, trials: s.trials + c.trials, makeups: s.makeups + c.makeups }), { enrolled: 0, trials: 0, makeups: 0 });
  const trials = d ? trialsThisWeek(d.items, today) : [];
  const onboarding = onboardingThisWeek(retentionStudents.value, today);
  const missed = missedTwoPlus(retentionRows.value.map((r) => r.signals));
  const lost = lostSummary(lostItems.value);
  const review = reviewCounts(messages.value);
  const att = membershipAttention.value;
  const w = weekOf(today);
  const go = (t: Parameters<typeof setTab>[0]) => () => setTab(t);
  return (
    <div class="ohome">
      <h2 class="ohome__title">
        Today · {formatFull(today)}
        <small>
          Week {formatMonthDay(w.from)} – {formatMonthDay(w.to)}
        </small>
      </h2>
      <div class="ohome__grid">
        <section class="ohome-card ohome-card--wide" aria-label="Today's classes">
          <header>
            <h3>{day === today ? "Today's classes" : `Classes ${formatMonthDay(day)}`}</h3>
            <span class="ohome-card__sum">
              {totals.enrolled} enrolled · {totals.trials} trial{totals.trials === 1 ? '' : 's'} · {totals.makeups} make-up{totals.makeups === 1 ? '' : 's'}
            </span>
          </header>
          {!cls.length && <p class="office__empty">No classes on the roster for this day.</p>}
          <div class="ohome-classes">
            {cls.map((c) => (
              <button
                key={c.id}
                class="ohome-class"
                onClick={() => {
                  activeClassId.value = c.id;
                  officeOpen.value = false;
                  officeLeave.value?.(); // v1.14.38 (review): inside Admin, leave Admin so the class shows on the roster
                }}
                title="Open this class on the roster"
              >
                <b>{c.label}</b>
                <span class="ohome-class__total">
                  <em>{c.total}</em> on the roster
                </span>
                <span>
                  <em>{c.enrolled}</em> enrolled
                </span>
                <span class={c.trials ? 'ohome-hl' : ''}>
                  <em>{c.trials}</em> trial{c.trials === 1 ? '' : 's'}
                </span>
                <span>
                  <em>{c.makeups}</em> make-up{c.makeups === 1 ? '' : 's'}
                </span>
                <small>
                  {c.present} present{c.absent ? ` · ${c.absent} absent` : ''}
                </small>
              </button>
            ))}
          </div>
        </section>

        <Card title="New trials this week" n={trials.length} link="Pipeline" onClick={go('pipeline')} loading={!d}>
          <ul class="office-list">
            {trials.slice(0, SHOW).map((t) => (
              <li key={t.id}>
                <b>{t.name}</b> <span>trial {relDay(t.trialDate, today)}</span>
              </li>
            ))}
          </ul>
          <More n={trials.length} />
        </Card>

        {st?.retention && (
          <Card title="Onboarding this week" n={onboarding.length} link="Pipeline" onClick={go('pipeline')} loading={!retentionStudents.value && retentionLoading.value} error={retentionError.value}>
            <ul class="office-list">
              {onboarding.slice(0, SHOW).map((o) => (
                <li key={o.studentId}>
                  <b>{o.name}</b> <span>first class {relDay(o.firstDay, today)}{o.className ? ` · ${o.className}` : ''}</span>
                </li>
              ))}
            </ul>
            <More n={onboarding.length} />
          </Card>
        )}

        {st?.retention && (
          <Card title="Missed 2+ classes" n={missed.length} link="Check-ins" onClick={go('checkins')} loading={!retentionStudents.value && retentionLoading.value} error={retentionError.value}>
            <ul class="office-list">
              {missed.slice(0, SHOW).map((s) => (
                <li key={s.student.id}>
                  <b>{s.student.name}</b> <span>missed {s.missedSinceLast} in a row{s.lastPresent ? ` · last came ${relDay(s.lastPresent, today)}` : ''}</span>
                </li>
              ))}
            </ul>
            <More n={missed.length} />
            {retentionStudents.value && openConcernCount.value !== missed.length && (
              <p class="office__hint" data-testid="missed-count-note">
                Check-ins lists {openConcernCount.value} on different rules (attendance dropping, pause ending soon, 14+ days since last class).
              </p>
            )}
          </Card>
        )}

        {st?.lostFound && (
          <Card title="Lost & Found" n={lost?.open ?? 0} link="Lost & Found" onClick={go('lostfound')} loading={!lost}>
            <p class="ohome-line">
              <b>{lost?.open ?? 0}</b> open item{lost?.open === 1 ? '' : 's'} · <b>{lost?.claims ?? 0}</b> "might be ours" request{lost?.claims === 1 ? '' : 's'}
            </p>
          </Card>
        )}

        <Card title="Coach review queue" n={review.waiting + review.approved} link="Messages" onClick={() => void openMessages()}>
          <p class="ohome-line">
            <b>{review.waiting}</b> waiting for a coach · <b>{review.approved}</b> approved, not sent yet
          </p>
          <p class="office__hint">Nothing sends from Admin; every text needs a coach's approval.</p>
        </Card>

        {st?.walkIns && (
          <Card title="Added by hand" n={openWalkIns.value.length} link="Added by hand" onClick={go('walkins')} loading={!walkInsData.value && !walkInsError.value} error={walkInsError.value}>
            <p class="ohome-line">
              <b>{openWalkIns.value.length}</b> to review{followupWalkIns.value.length ? ` · ${followupWalkIns.value.length} flagged for follow-up` : ''} (last 14 days, no enrollment)
            </p>
            {openWalkIns.value.slice(0, SHOW).map((c) => (
              <p key={c.key} class="ohome-line">
                {c.name} · {formatMonthDay(c.date)} · <span class={`wlk-badge wlk-badge--${c.suggestion.kind}`}>{SUGGESTION_LABEL[c.suggestion.kind]}</span>
              </p>
            ))}
            <More n={openWalkIns.value.length} />
          </Card>
        )}

        {st?.memberships && (
          <Card
            title="Memberships"
            n={att?.count ?? 0}
            link="Needs attention"
            onClick={() => {
              membershipsView.value = 'attention';
              setTab('memberships');
            }}
            loading={!att && !membershipsError.value}
            error={membershipsError.value}
          >
            <p class="ohome-line">
              <b>{att?.count ?? 0}</b> need attention
              {att && att.expected.length > 0 ? ` · ${att.expected.reduce((s, g) => s + g.rows.length, 0)} waiting on enrollment rates (expected)` : ''}
            </p>
          </Card>
        )}
      </div>
    </div>
  );
}

function setTab(t: 'pipeline' | 'checkins' | 'lostfound' | 'memberships' | 'walkins') {
  officeTab.value = t;
}

function More({ n }: { n: number }) {
  return n > SHOW ? <p class="office__hint">+ {n - SHOW} more</p> : null;
}

function Card(p: { title: string; n: number; link: string; onClick: () => void; loading?: boolean; error?: string | null; children?: preact.ComponentChildren }) {
  return (
    <section class="ohome-card" aria-label={p.title}>
      <header>
        <h3>
          {p.title} {!p.loading && <span class={`ohome-n ${p.n ? 'ohome-n--on' : ''}`}>{p.n}</span>}
        </h3>
        <button class="msg-btn msg-btn--ghost ohome-open" onClick={p.onClick}>
          Open {p.link} ›
        </button>
      </header>
      {p.error ? <div class="office__error">{p.error}</div> : p.loading ? <p class="office__empty">Loading…</p> : p.children}
    </section>
  );
}
