import { useMemo, useState } from 'preact/hooks';
import type { AdminSession } from './api';
import { classWeekdays } from './adminClassSchedule';
import { formatAdminDate } from './adminDates';
import { AdminLoading, AdminReadError } from './AdminReadState';
import type { RollingAttendanceFilters, RollingWeekLabel } from './rollingAttendanceTypes';
import { useRollingAttendance } from './useRollingAttendance';
import {
  EMPTY_ROLLING_FILTERS,
  availableRollingDetails,
  filterRollingClasses,
  filterRollingCleanup,
  filterRollingCreates,
  filterRollingPaused,
  filterRollingProtected,
  filterRollingSessions,
  rollingCleanupCsv,
  rollingCreatesCsv,
  rollingMarkdownSummary,
  spotStatusBadge,
} from '../domain/rollingAttendanceView';
import { downloadCsv } from '../ui/OfficePrint';
import './rollingAttendance.css';

type RollingTab = 'classes' | 'creates' | 'protected' | 'cleanup' | 'paused';
const WEEKS: readonly RollingWeekLabel[] = ['WEEK 1', 'WEEK 2', 'WEEK 3'];

export function RollingAttendance({ session, onUnauthorized, onSelect }: {
  session: AdminSession;
  onUnauthorized: () => void;
  onSelect: (student: { id: string; name: string }) => void;
}) {
  const report = useRollingAttendance(session, onUnauthorized);
  const [filters, setFilters] = useState<RollingAttendanceFilters>(EMPTY_ROLLING_FILTERS);
  const [tab, setTab] = useState<RollingTab>('classes');
  const [expandedSession, setExpandedSession] = useState<string | null>(null);
  const [showDraft, setShowDraft] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);

  const data = report.data;
  const details = useMemo(() => (data ? availableRollingDetails(data) : []), [data]);
  const filteredClasses = useMemo(() => (data ? filterRollingClasses(data.classes, filters) : []), [data, filters]);
  const filteredSessions = useMemo(() => (data ? filterRollingSessions(data.sessions, filters) : []), [data, filters]);
  const filteredCreates = useMemo(() => (data ? filterRollingCreates(data.creates, filters) : []), [data, filters]);
  const filteredProtected = useMemo(() => (data ? filterRollingProtected(data.protectedRows, filters) : []), [data, filters]);
  const filteredCleanup = useMemo(() => (data ? filterRollingCleanup(data.cleanupCandidates, filters) : []), [data, filters]);
  const filteredPaused = useMemo(() => (data ? filterRollingPaused(data.paused, filters) : []), [data, filters]);
  const draftSummary = useMemo(() => (data && showDraft ? rollingMarkdownSummary(data) : ''), [data, showDraft]);

  if (report.enabled === false) return null;

  const setFilter = <K extends keyof RollingAttendanceFilters>(key: K, value: RollingAttendanceFilters[K]) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const hasFilters = Object.values(filters).some(Boolean);

  const copySummary = async () => {
    if (!data) return;
    const text = rollingMarkdownSummary(data);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopyStatus('Dry-run summary copied to clipboard.');
      } else {
        setShowDraft(true);
        setCopyStatus('Summary opened below to copy by hand.');
      }
    } catch {
      setShowDraft(true);
      setCopyStatus('Summary opened below to copy by hand.');
    }
  };

  const activeCountLabel = (() => {
    if (!data) return '';
    if (tab === 'classes') return `${filteredClasses.length} ${filteredClasses.length === 1 ? 'class' : 'classes'} · ${filteredSessions.length} ${filteredSessions.length === 1 ? 'session' : 'sessions'}`;
    if (tab === 'creates') return `${filteredCreates.length} ${filteredCreates.length === 1 ? 'row' : 'rows'} to create`;
    if (tab === 'protected') return `${filteredProtected.length} protected ${filteredProtected.length === 1 ? 'row' : 'rows'}`;
    if (tab === 'cleanup') return `${filteredCleanup.length} stale ${filteredCleanup.length === 1 ? 'row' : 'rows'} (dry run)`;
    return `${filteredPaused.length} paused · ${data.problems.length} ${data.problems.length === 1 ? 'problem' : 'problems'}`;
  })();

  return (
    <section class="mima-admin-rolling" aria-labelledby="admin-rolling-heading">
      <div class="mima-admin-section-heading">
        <div>
          <h2 id="admin-rolling-heading">Rolling 3-week attendance</h2>
          {data && (
            <p class="mima-admin-rolling-subtitle">
              {formatAdminDate(data.window.from)} – {formatAdminDate(data.window.to)} · Pacific/Honolulu · Read-only dry run
            </p>
          )}
        </div>
        <button type="button" onClick={report.refresh}>Refresh</button>
      </div>

      {report.failed && <AdminReadError label="rolling 3-week attendance" status={report.errorStatus} onRetry={report.refresh} />}
      {!data ? !report.failed && <AdminLoading label="rolling 3-week attendance" /> : (
        <>
          <dl class="mima-admin-rolling-totals" aria-label="Rolling 3-week totals">
            <div><dt>To create</dt><dd>{data.counts.create}</dd></div>
            <div><dt>Existing in window</dt><dd>{data.counts.existingInWindow}</dd></div>
            <div><dt>Protected (kept)</dt><dd>{data.counts.keptProtected}</dd></div>
            <div><dt>Kept unchanged</dt><dd>{data.counts.keptUnchanged}</dd></div>
            <div><dt>Would tag (dry run)</dt><dd>{data.counts.wouldTag}</dd></div>
            <div><dt>Skipped (closed / paused)</dt><dd>{data.counts.skippedClosed} / {data.counts.skippedPaused}</dd></div>
          </dl>

          <p class="mima-admin-rolling-meta">
            Read-only preview from Enrollments ({data.counts.enrollments} in generator view). Nothing is created, tagged, deleted, or sent from this screen.
            {data.counts.taggedIgnored > 0 ? ` ${data.counts.taggedIgnored} already-tagged rows ignored.` : ''}
            {data.generateFlagOn ? ' Server create flag (MIMA_ROLLING_GENERATE) is ON.' : ' Server create flag (MIMA_ROLLING_GENERATE) is OFF.'}
          </p>

          {data.warnings.length > 0 && (
            <div class="mima-admin-rolling-warnings" role="region" aria-label="Dry-run warnings">
              {data.warnings.map((w) => <p key={w} class="mima-admin-rolling-warning">{w}</p>)}
            </div>
          )}

          {data.closed.length > 0 && (
            <div class="mima-admin-rolling-closures" aria-label="Closures in window">
              <strong>Closures applied:</strong>
              {data.closed.map((c) => (
                <span key={`${c.date}|${c.classId ?? 'studio'}`} class="mima-admin-chip">
                  {formatAdminDate(c.date)} · {c.title}{c.className ? ` (${c.className})` : ''}
                </span>
              ))}
            </div>
          )}

          <div class="mima-admin-rolling-filters" aria-label="Rolling attendance filters">
            <label>
              Week
              <select aria-label="Week" value={filters.week} onChange={(e) => setFilter('week', e.currentTarget.value as RollingAttendanceFilters['week'])}>
                <option value="">All 3 weeks</option>
                {WEEKS.map((w) => <option key={w} value={w}>{w}</option>)}
              </select>
            </label>
            <label>
              Day
              <select aria-label="Day" value={filters.day} onChange={(e) => setFilter('day', e.currentTarget.value)}>
                <option value="">All days</option>
                {classWeekdays.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
            <label>
              Class
              <select aria-label="Class" value={filters.classId} onChange={(e) => setFilter('classId', e.currentTarget.value)}>
                <option value="">All classes</option>
                {data.classes.map((cls) => <option key={cls.id} value={cls.id}>{cls.name}</option>)}
              </select>
            </label>
            <label>
              Attendance detail
              <select aria-label="Attendance detail" value={filters.detail} onChange={(e) => setFilter('detail', e.currentTarget.value)}>
                <option value="">All details</option>
                {details.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
            <label>
              Class spots
              <select aria-label="Class spots" value={filters.spots} onChange={(e) => setFilter('spots', e.currentTarget.value as RollingAttendanceFilters['spots'])}>
                <option value="">All classes</option>
                <option value="open">Open spots</option>
                <option value="full-or-over">Full or over capacity</option>
                <option value="over">Over capacity only</option>
              </select>
            </label>
            <label>
              Search student or class
              <input
                type="search"
                aria-label="Search student or class"
                placeholder="Name or class…"
                value={filters.search}
                onInput={(e) => setFilter('search', e.currentTarget.value)}
              />
            </label>
          </div>

          <div class="mima-admin-rolling-actions">
            {hasFilters && (
              <button type="button" onClick={() => setFilters(EMPTY_ROLLING_FILTERS)}>Clear filters</button>
            )}
            <button
              type="button"
              disabled={!filteredCreates.length}
              onClick={() => downloadCsv(`rolling-creates-${data.asOf}.csv`, rollingCreatesCsv(data, filteredCreates))}
            >
              Download creates CSV
            </button>
            <button
              type="button"
              disabled={!filteredCleanup.length}
              onClick={() => downloadCsv(`rolling-cleanup-dryrun-${data.asOf}.csv`, rollingCleanupCsv(data, filteredCleanup))}
            >
              Download cleanup CSV
            </button>
            <button type="button" onClick={() => void copySummary()}>Copy dry-run summary</button>
            <button type="button" onClick={() => setShowDraft((v) => !v)}>
              {showDraft ? 'Hide Markdown draft' : 'Show Markdown draft'}
            </button>
          </div>

          {copyStatus && <p class="mima-admin-rolling-meta" role="status">{copyStatus}</p>}

          {showDraft && (
            <section class="mima-admin-panel" aria-label="Dry-run Markdown draft">
              <h3>Dry-run summary draft (copy only — never sent)</h3>
              <textarea class="mima-admin-rolling-draft" readOnly aria-label="Dry-run Markdown summary" value={draftSummary} />
            </section>
          )}

          <div class="mima-admin-rolling-tabs" role="tablist" aria-label="Rolling attendance sections">
            <button type="button" role="tab" aria-selected={tab === 'classes'} onClick={() => setTab('classes')}>
              Classes &amp; spots ({filteredClasses.length})
            </button>
            <button type="button" role="tab" aria-selected={tab === 'creates'} onClick={() => setTab('creates')}>
              To create ({filteredCreates.length})
            </button>
            <button type="button" role="tab" aria-selected={tab === 'protected'} onClick={() => setTab('protected')}>
              Protected ({filteredProtected.length})
            </button>
            <button type="button" role="tab" aria-selected={tab === 'cleanup'} onClick={() => setTab('cleanup')}>
              Cleanup dry run ({filteredCleanup.length})
            </button>
            <button type="button" role="tab" aria-selected={tab === 'paused'} onClick={() => setTab('paused')}>
              Paused &amp; problems ({filteredPaused.length + data.problems.length})
            </button>
          </div>

          <p role="status" data-testid="rolling-active-count">{activeCountLabel}</p>

          {tab === 'classes' && (
            <div class="mima-admin-rolling-grid">
              {!filteredClasses.length && <p class="mima-admin-empty">No classes match these filters.</p>}
              {filteredClasses.map((cls) => {
                const badge = spotStatusBadge(cls.capacity, cls.activeSpotCount, cls.openSpots, cls.overCapacityBy);
                const classSessions = filteredSessions.filter((s) => s.classId === cls.id);
                return (
                  <section key={cls.id} class="mima-admin-panel" aria-label={cls.name}>
                    <div class="mima-admin-rolling-card-head">
                      <h3>{cls.name}</h3>
                      <span class={`mima-admin-rolling-spot mima-admin-rolling-spot--${badge.tone}`}>{badge.label}</span>
                    </div>
                    <p class="mima-admin-rolling-meta">
                      {cls.day || 'Day not recorded'}{cls.time ? ` · ${cls.time}` : ''} · +{cls.createCount} to create · {cls.existingCount} existing · {cls.protectedCount} protected
                      {cls.leavingCount > 0 ? ` · ${cls.leavingCount} leaving soon (not counted toward fullness)` : ''}
                      {cls.staffCount > 0 ? ` · ${cls.staffCount} staff` : ''}
                      {cls.pausedSkipCount > 0 ? ` · ${cls.pausedSkipCount} paused skips` : ''}
                    </p>
                    {classSessions.length > 0 && (
                      <ul class="mima-admin-rolling-list">
                        {classSessions.map((sessionItem) => {
                          const sBadge = spotStatusBadge(sessionItem.capacity, sessionItem.spotCount, sessionItem.openSpots, sessionItem.overCapacityBy);
                          const isExpanded = expandedSession === sessionItem.key;
                          return (
                            <li key={sessionItem.key}>
                              <div>
                                <strong>{formatAdminDate(sessionItem.date)}</strong> ({sessionItem.week})
                                {sessionItem.closedTitle ? (
                                  <span class="mima-admin-chip">Closed: {sessionItem.closedTitle}</span>
                                ) : (
                                  <span class="mima-admin-rolling-meta">
                                    {' '}· {sessionItem.expectedCount} expected ({sessionItem.existingCount} existing, +{sessionItem.createCount} to create{sessionItem.specialCount ? `, ${sessionItem.specialCount} special` : ''})
                                  </span>
                                )}
                              </div>
                              <div class="mima-admin-rolling-badges">
                                {!sessionItem.closedTitle && (
                                  <span class={`mima-admin-rolling-spot mima-admin-rolling-spot--${sBadge.tone}`}>{sBadge.label}</span>
                                )}
                                {sessionItem.rows.length > 0 && (
                                  <button
                                    type="button"
                                    aria-expanded={isExpanded}
                                    onClick={() => setExpandedSession(isExpanded ? null : sessionItem.key)}
                                  >
                                    {isExpanded ? 'Hide roster' : `View roster (${sessionItem.rows.length})`}
                                  </button>
                                )}
                              </div>
                              {isExpanded && sessionItem.rows.length > 0 && (
                                <ul class="mima-admin-rolling-list" style={{ width: '100%' }}>
                                  {sessionItem.rows.map((r, idx) => (
                                    <li key={`${r.studentId}-${idx}`}>
                                      <button
                                        type="button"
                                        class="mima-admin-link"
                                        onClick={() => onSelect({ id: r.studentId, name: r.studentName })}
                                      >
                                        {r.studentName}
                                      </button>
                                      <span class="mima-admin-rolling-badges">
                                        <span class="mima-admin-chip">{r.detail}</span>
                                        <span class="mima-admin-chip">{r.source === 'create' ? 'To create' : 'Existing'}</span>
                                        {r.protectedReason && <span class="mima-admin-chip">Protected: {r.protectedReason}</span>}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          )}

          {tab === 'creates' && (
            <section class="mima-admin-panel" aria-label="Rows to create">
              <h3>Planned creates (dry run)</h3>
              {!filteredCreates.length ? (
                <p class="mima-admin-empty">No planned rows match these filters.</p>
              ) : (
                <ul class="mima-admin-rolling-list">
                  {filteredCreates.map((row) => (
                    <li key={row.key}>
                      <div>
                        <button type="button" class="mima-admin-link" onClick={() => onSelect({ id: row.studentId, name: row.studentName })}>
                          {row.studentName}
                        </button>
                        <div class="mima-admin-rolling-meta">
                          {formatAdminDate(row.date)} ({row.week}) · {row.className}
                          {row.pauseEnd ? ` · Pause ends ${formatAdminDate(row.pauseEnd)}` : ''}
                        </div>
                      </div>
                      <span class="mima-admin-chip">{row.detail}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {tab === 'protected' && (
            <section class="mima-admin-panel" aria-label="Protected rows">
              <h3>Protected rows (kept by Sunday cleanup)</h3>
              {Object.keys(data.keptSummary).length > 0 && (
                <div class="mima-admin-rolling-closures">
                  {Object.entries(data.keptSummary).sort(([a], [b]) => a.localeCompare(b)).map(([reason, count]) => (
                    <span key={reason} class="mima-admin-chip">{reason}: {count}</span>
                  ))}
                </div>
              )}
              {!filteredProtected.length ? (
                <p class="mima-admin-empty">No protected rows match these filters.</p>
              ) : (
                <ul class="mima-admin-rolling-list">
                  {filteredProtected.map((row) => (
                    <li key={row.rowId}>
                      <div>
                        {row.studentId ? (
                          <button type="button" class="mima-admin-link" onClick={() => onSelect({ id: row.studentId!, name: row.studentName })}>
                            {row.studentName}
                          </button>
                        ) : (
                          <strong>{row.studentName}</strong>
                        )}
                        <div class="mima-admin-rolling-meta">
                          {formatAdminDate(row.date)} ({row.week}) · {row.className} · {row.detail}
                        </div>
                      </div>
                      <span class="mima-admin-chip">Kept: {row.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {tab === 'cleanup' && (
            <section class="mima-admin-panel" aria-label="Cleanup dry run">
              <h3>Sunday cleanup dry run (soft-delete tags only — never deletes)</h3>
              <p class="mima-admin-rolling-meta">
                Revision 2 KEEP_UNCHANGED is active: {data.counts.keptUnchanged} matching future rows are kept unchanged; only stale rows ({data.counts.wouldTag}) would be tagged. Safety cap: {data.counts.tagCap} rows.
              </p>
              {Object.keys(data.tagReasonSummary).length > 0 && (
                <div class="mima-admin-rolling-closures">
                  {Object.entries(data.tagReasonSummary).sort(([a], [b]) => a.localeCompare(b)).map(([reason, count]) => (
                    <span key={reason} class="mima-admin-chip">{reason}: {count}</span>
                  ))}
                </div>
              )}
              {!filteredCleanup.length ? (
                <p class="mima-admin-empty">No stale rows match these filters.</p>
              ) : (
                <ul class="mima-admin-rolling-list">
                  {filteredCleanup.map((row) => (
                    <li key={row.rowId}>
                      <div>
                        {row.studentId ? (
                          <button type="button" class="mima-admin-link" onClick={() => onSelect({ id: row.studentId!, name: row.studentName })}>
                            {row.studentName}
                          </button>
                        ) : (
                          <strong>{row.studentName}</strong>
                        )}
                        <div class="mima-admin-rolling-meta">
                          {formatAdminDate(row.date)} ({row.week}) · {row.className} · {row.detail}
                        </div>
                      </div>
                      <span class="mima-admin-chip">Would tag: {row.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {tab === 'paused' && (
            <div class="mima-admin-rolling-grid">
              <section class="mima-admin-panel" aria-label="Paused enrollments">
                <h3>Paused enrollments in window</h3>
                {!filteredPaused.length ? (
                  <p class="mima-admin-empty">No paused enrollments match these filters.</p>
                ) : (
                  <ul class="mima-admin-rolling-list">
                    {filteredPaused.map((p) => (
                      <li key={p.enrollmentId}>
                        <div>
                          <button type="button" class="mima-admin-link" onClick={() => onSelect({ id: p.studentId, name: p.studentName })}>
                            {p.studentName}
                          </button>
                          <div class="mima-admin-rolling-meta">
                            {p.className} · {p.status} · After {p.pauseStarts ? formatAdminDate(p.pauseStarts) : '—'} until {p.pauseEnds ? formatAdminDate(p.pauseEnds) : 'open-ended'}
                          </div>
                        </div>
                        <span class="mima-admin-chip">
                          {p.skippedDates.length ? `Skipped: ${p.skippedDates.map((d) => formatAdminDate(d)).join(', ')}` : 'Returns in window'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section class="mima-admin-panel" aria-label="Planning problems">
                <h3>Enrollments needing review ({data.problems.length})</h3>
                {!data.problems.length ? (
                  <p class="mima-admin-empty">No enrollment planning problems found.</p>
                ) : (
                  <ul class="mima-admin-rolling-list">
                    {data.problems.map((p) => (
                      <li key={p.enrollmentId}>
                        <div>
                          {p.studentId && p.studentName ? (
                            <button type="button" class="mima-admin-link" onClick={() => onSelect({ id: p.studentId!, name: p.studentName! })}>
                              {p.studentName}
                            </button>
                          ) : (
                            <strong>{p.enrollmentId}</strong>
                          )}
                          {p.className && <span class="mima-admin-rolling-meta"> · {p.className}</span>}
                        </div>
                        <span class="mima-admin-chip">{p.why}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </section>
  );
}
