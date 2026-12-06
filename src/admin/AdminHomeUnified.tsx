import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formatFull, formatMonthDay, todayInStudioTz } from '../domain/dates';
import { classSummaries } from '../domain/officeHome';
import { sortedRoster } from '../domain/roster';
import { activeClassId, classes as rosterClasses, rows as rosterRows, selectedDate } from '../state/store';
import { dueCount, officeData, officeOpen, officeStatus } from '../state/office';
import { openConcernCount, retentionStudents } from '../state/retention';
import { openWalkIns, walkInsData } from '../state/walkIns';
import type { AdminDestination } from './AdminMenu';
import type { AdminDestinationItem } from './adminMenuGroups';
import type { AdminSession } from './api';
import {
  buildNeedsAttentionCards,
  countBillingGaps,
  countPauseReturns,
  filterAdminHomeDestinations,
  groupAdminHomeDestinations,
  type AdminHomeSection,
  type AdminHomeSectionId,
} from './adminHomeModel';
import type { BillingGapsReport } from './billingGapsTypes';
import type { EnrollmentDirectoryRow } from './enrollmentDirectoryTypes';
import type { TrialsWaitlistReport } from './trialsWaitlistTypes';
import { useAdminResource } from './useAdminResource';
import './admin-home.css';
import './admin-home-unified.css';

export interface AdminHomeUnifiedProps {
  session?: AdminSession;
  onUnauthorized?: () => void;
  onSelect: (destination: AdminDestination) => void;
  onLeaveToRoster?: () => void;
  onStudentSearch?: () => void;
  destinations: readonly AdminDestinationItem[];
  trialsWaitlistEnabled?: boolean;
  /** When explicitly false, renders nothing so flag-off stays 100% inert. */
  enabled?: boolean;
}

function screenCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'screen' : 'screens'}`;
}

export function AdminHomeUnified({
  session,
  onUnauthorized,
  onSelect,
  onLeaveToRoster,
  onStudentSearch,
  destinations,
  trialsWaitlistEnabled = false,
  enabled = true,
}: AdminHomeUnifiedProps) {
  const [activeSectionId, setActiveSectionId] = useState<AdminHomeSectionId | null>(null);
  const [query, setQuery] = useState('');
  const sectionHeading = useRef<HTMLHeadingElement>(null);
  const noop = () => undefined;

  const activeSession = enabled && session ? session : null;
  const currentEnrollments = useAdminResource<EnrollmentDirectoryRow[]>(
    activeSession ? 'enrollments?scope=current' : null,
    activeSession ?? { coachToken: '' },
    0,
    onUnauthorized ?? noop,
    true,
  );
  const billingGaps = useAdminResource<BillingGapsReport>(
    activeSession ? 'billing-gaps' : null,
    activeSession ?? { coachToken: '' },
    0,
    onUnauthorized ?? noop,
    true,
  );
  const trialsWaitlist = useAdminResource<TrialsWaitlistReport>(
    activeSession && trialsWaitlistEnabled ? 'trials-waitlist' : null,
    activeSession ?? { coachToken: '' },
    0,
    onUnauthorized ?? noop,
    true,
  );

  const sections = useMemo(
    () => groupAdminHomeDestinations(destinations),
    [destinations],
  );
  const primarySections = useMemo(
    () => sections.filter((section) => !section.collapsedByDefault),
    [sections],
  );
  const collapsedSections = useMemo(
    () => sections.filter((section) => section.collapsedByDefault),
    [sections],
  );
  const activeSection: AdminHomeSection | undefined = activeSectionId
    ? sections.find((section) => section.id === activeSectionId)
    : undefined;

  const trimmedQuery = query.trim();
  const searchMatches = useMemo(
    () => (trimmedQuery ? filterAdminHomeDestinations(sections, trimmedQuery) : []),
    [sections, trimmedQuery],
  );

  useEffect(() => {
    if (activeSection) sectionHeading.current?.focus({ preventScroll: true });
  }, [activeSection?.id]);

  if (!enabled) return null;

  const st = officeStatus.value;
  const today = officeData.value?.today ?? todayInStudioTz();
  const day = selectedDate.value || today;

  // Read-only Needs attention counts from already-loaded signals + cached Admin resources.
  // v1.14.110 (integration review): the SAME Check-ins number as the bell and the Admin sheet (src/state/openItems.ts uses
  // openConcernCount; CALAHR items 1 and 14). The branch showed max(missed 2+, open concerns), which could disagree with the bell.
  const checkinsCount = retentionStudents.value ? openConcernCount.value : null;
  const pauseReturnsCount = currentEnrollments.data
    ? countPauseReturns(currentEnrollments.data, today)
    : null;
  const billingGapsCount = countBillingGaps(billingGaps.data);
  const trialsWaitlistCount = trialsWaitlist.data
    ? trialsWaitlist.data.totals.trialsThisWeek + trialsWaitlist.data.totals.waitlisted
    : null;

  const attentionCards = buildNeedsAttentionCards({
    officeEnabled: st?.enabled === true,
    retentionEnabled: st?.retention === true,
    walkInsEnabled: st?.walkIns === true,
    trialsWaitlistEnabled,
    followupsCount: officeData.value ? dueCount.value : null,
    checkinsCount,
    walkInsCount: walkInsData.value ? openWalkIns.value.length : null,
    trialsWaitlistCount,
    pauseReturnsCount,
    billingGapsCount,
  });

  const todayClasses = classSummaries(sortedRoster(rosterRows.value), rosterClasses.value);
  const totals = todayClasses.reduce(
    (sum, item) => ({
      enrolled: sum.enrolled + item.enrolled,
      present: sum.present + item.present,
      trials: sum.trials + item.trials,
    }),
    { enrolled: 0, present: 0, trials: 0 },
  );

  const pick = (key: string) => onSelect(key as AdminDestination);

  return (
    <section class="mima-admin-home mima-admin-unified" aria-labelledby="admin-home-unified-heading" data-testid="admin-home-unified">
      <div class="mima-admin-home-head">
        <div>
          <h2 id="admin-home-unified-heading">Admin home</h2>
          <p class="mima-admin-home-lede">
            {formatFull(today)} · Needs attention first, then everyday sections.
          </p>
        </div>
        <div class="mima-admin-home-jump" role="search" aria-label="Find an Admin screen">
          <label>
            Find a screen
            <input
              type="search"
              placeholder="Search screens (e.g. billing, pay, birthdays)"
              value={query}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
          </label>
          {trimmedQuery && (
            <button type="button" onClick={() => setQuery('')}>
              Clear
            </button>
          )}
          {onStudentSearch && (
            <button type="button" onClick={onStudentSearch}>
              Find a student
            </button>
          )}
        </div>
      </div>

      {trimmedQuery ? (
        <div aria-label="Matching Admin screens">
          <p class="mima-admin-home-status" role="status">
            {searchMatches.length === 1
              ? '1 matching screen'
              : `${searchMatches.length} matching screens`}
          </p>
          {searchMatches.length > 0 ? (
            <div class="mima-admin-home-items">
              {searchMatches.map(({ item, sectionTitle }) => (
                <button
                  key={item.key}
                  type="button"
                  class="mima-admin-home-item"
                  onClick={() => pick(item.key)}
                >
                  <span class="mima-admin-home-item-head">
                    <strong>{item.label}</strong>
                    <span class="mima-admin-chip">{sectionTitle}</span>
                  </span>
                  <small>{item.detail}</small>
                </button>
              ))}
            </div>
          ) : (
            <p class="mima-admin-empty" role="status">
              No screens match “{trimmedQuery}”.
            </p>
          )}
        </div>
      ) : activeSection ? (
        <div class="mima-admin-home-group-view" aria-label={`${activeSection.title} screens`}>
          <div class="mima-admin-home-group-bar">
            <button
              type="button"
              class="mima-admin-home-back"
              onClick={() => setActiveSectionId(null)}
            >
              <span aria-hidden="true">‹</span> All sections
            </button>
            <div class="mima-admin-home-group-heading">
              <h3 ref={sectionHeading} tabIndex={-1}>{activeSection.title}</h3>
              <p>{activeSection.summary}</p>
            </div>
          </div>
          <div class="mima-admin-home-items">
            {activeSection.items.map((item) => (
              <button
                key={item.key}
                type="button"
                class="mima-admin-home-item"
                onClick={() => pick(item.key)}
              >
                <strong>{item.label}</strong>
                <small>{item.detail}</small>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          {attentionCards.length > 0 && (
            <section aria-label="Needs attention today">
              <div class="mima-admin-unified-subhead">
                <h3>Needs attention today</h3>
                <small>Tap any card to open its screen</small>
              </div>
              <div class="mima-admin-attention-grid">
                {attentionCards.map((card) => {
                  const hasAlert = typeof card.count === 'number' && card.count > 0;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      class={`mima-admin-attention-card${hasAlert ? ' mima-admin-attention-card--alert' : ''}`}
                      data-attention-card={card.id}
                      onClick={() => onSelect(card.destination)}
                    >
                      <span class="mima-admin-attention-card-top">
                        <span class="mima-admin-attention-label">{card.label}</span>
                        <span
                          class={`mima-admin-attention-count${hasAlert ? ' mima-admin-attention-count--alert' : ''}`}
                          aria-label={card.count === null ? `${card.label} count not loaded yet` : `${card.count} ${card.label}`}
                        >
                          {card.count === null ? '—' : card.count}
                        </span>
                      </span>
                      <span class="mima-admin-attention-sub">{card.subtitle}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section class="mima-admin-glance-panel" aria-label="Today at a glance">
            <div class="mima-admin-unified-subhead">
              <h3>{day === today ? 'Today at a glance' : `Classes on ${formatMonthDay(day)}`}</h3>
              <small>
                {totals.enrolled} enrolled · {totals.present} present
                {totals.trials ? ` · ${totals.trials} trial${totals.trials === 1 ? '' : 's'}` : ''}
              </small>
            </div>
            {todayClasses.length > 0 ? (
              <div class="mima-admin-glance-grid">
                {todayClasses.map((cls) => (
                  <button
                    key={cls.id}
                    type="button"
                    class="mima-admin-glance-class"
                    data-glance-class={cls.id}
                    onClick={() => {
                      activeClassId.value = cls.id;
                      officeOpen.value = false;
                      if (onLeaveToRoster) onLeaveToRoster();
                      else onSelect('enrollments-by-day');
                    }}
                  >
                    <strong>{cls.label}</strong>
                    <span class="mima-admin-glance-counts">
                      {cls.enrolled} enrolled · {cls.total} on roster
                    </span>
                    <span class="mima-admin-glance-present">
                      {cls.present} present{cls.absent ? ` · ${cls.absent} absent` : ''}
                      {cls.trials ? ` · ${cls.trials} trial${cls.trials === 1 ? '' : 's'}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p class="mima-admin-empty">No classes loaded for this day.</p>
            )}
          </section>

          <section aria-label="Admin sections">
            <div class="mima-admin-unified-subhead">
              <h3>Sections</h3>
              <small>Six areas · Setup &amp; health stays collapsed below</small>
            </div>
            <div class="mima-admin-home-groups" role="group" aria-label="Primary Admin sections">
              {primarySections.map((section) => (
                <button
                  key={section.id}
                  type="button"
                  class={`mima-admin-home-tile${section.requiresFreshPin ? ' mima-admin-home-tile--pin' : ''}`}
                  data-admin-home-section={section.id}
                  onClick={() => {
                    if (section.items.length === 1) pick(section.items[0].key);
                    else setActiveSectionId(section.id);
                  }}
                >
                  <span class="mima-admin-home-tile-top">
                    <span class="mima-admin-home-tile-title">{section.title}</span>
                    {section.requiresFreshPin ? (
                      <span class="mima-admin-pin-badge">Second PIN</span>
                    ) : (
                      <span class="mima-admin-chip">{screenCountLabel(section.items.length)}</span>
                    )}
                  </span>
                  <span class="mima-admin-home-tile-summary">{section.summary}</span>
                  <span class="mima-admin-home-tile-preview">
                    {section.items.map((item) => item.label).join(' · ')}
                  </span>
                </button>
              ))}
            </div>
          </section>

          {collapsedSections.length > 0 && (
            <div class="mima-admin-home-collapsed">
              {collapsedSections.map((section) => (
                <details
                  key={section.id}
                  class="mima-admin-home-disclosure"
                  data-admin-home-group={section.id}
                >
                  <summary data-admin-home-section={section.id}>
                    <span class="mima-admin-home-disclosure-meta">
                      <span>{section.title}</span>
                      <small>{section.summary}</small>
                    </span>
                    <span class="mima-admin-chip">{screenCountLabel(section.items.length)}</span>
                  </summary>
                  <div class="mima-admin-home-disclosure-body">
                    <div class="mima-admin-home-items">
                      {section.items.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          class="mima-admin-home-item"
                          onClick={() => pick(item.key)}
                        >
                          <strong>{item.label}</strong>
                          <small>{item.detail}</small>
                        </button>
                      ))}
                    </div>
                  </div>
                </details>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
