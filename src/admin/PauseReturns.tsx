import { useMemo, useState } from 'preact/hooks';
import { addDays, todayInStudioTz } from '../domain/dates';
import { RETENTION_RULES } from '../domain/retention';
import type { AdminSession } from './api';
import { formatAdminDate } from './adminDates';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { EnrollmentStatusChip } from './EnrollmentStatusChip';
import type { EnrollmentDirectoryRow } from './enrollmentDirectoryTypes';
import { clearAdminResourceCache, useAdminResource } from './useAdminResource';
import { PauseStudentSheet } from './PauseStudentSheet';
import {
  dismissSignalStudent,
  filterActiveSignals,
  readDismissedSignals,
  type BreakSignalReason,
} from './pauseStudentTypes';
import { usePauseBreakSignals, usePauseStudentStatus } from './usePauseStudent';
import { PersonLine } from '../ui/PersonLine';
import './pause-returns.css';

type SelectStudent = (student: { id: string; name: string; enrollmentId?: string }) => void;
const horizon = RETENTION_RULES.pauseSoonDays;

export function PauseReturns({ session, onUnauthorized, onSelect, personLineEnabled = false }: {
  session: AdminSession;
  onUnauthorized: () => void;
  onSelect: SelectStudent;
  personLineEnabled?: boolean;
}) {
  const [revision, setRevision] = useState(0);
  const { data, failed, errorStatus } = useAdminResource<EnrollmentDirectoryRow[]>(
    'enrollments?scope=current', session, revision, onUnauthorized, true,
  );
  const pauseStatus = usePauseStudentStatus(session, onUnauthorized);
  const pauseEnabled = pauseStatus.data?.enabled === true;
  const signals = usePauseBreakSignals(session, pauseEnabled, onUnauthorized, revision);
  const refresh = () => {
    clearAdminResourceCache();
    setRevision((previous) => previous + 1);
  };
  const today = todayInStudioTz();
  const through = addDays(today, horizon);
  const [dismissed, setDismissed] = useState<Record<string, string>>(() => readDismissedSignals(today));
  const [reasonFilter, setReasonFilter] = useState<'all' | BreakSignalReason>('all');
  const [pauseTarget, setPauseTarget] = useState<{ id: string; name: string } | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const activeSignals = useMemo(() => {
    const items = signals.data ? filterActiveSignals(signals.data.items, dismissed, today) : [];
    return reasonFilter === 'all' ? items : items.filter((item) => item.reason === reasonFilter);
  }, [signals.data, dismissed, today, reasonFilter]);
  const totalActiveSignals = useMemo(
    () => (signals.data ? filterActiveSignals(signals.data.items, dismissed, today).length : 0),
    [signals.data, dismissed, today],
  );

  const paused = data?.filter(({ statusGroup, pauseStart, pauseEnd }) =>
    statusGroup === 'Paused (spot held)' ||
    (statusGroup === 'Active' && pauseStart && pauseEnd && pauseStart < today && today <= pauseEnd),
  ) ?? [];
  const sorted = paused.sort((a, b) => (a.pauseEnd ?? '').localeCompare(b.pauseEnd ?? '') ||
    a.studentName.localeCompare(b.studentName));
  const upcoming = sorted.filter(({ pauseEnd }) => pauseEnd && today <= pauseEnd && pauseEnd <= through);
  const review = sorted.filter(({ pauseEnd }) => !pauseEnd || pauseEnd < today);
  const personByStudent = useMemo(
    () => new Map((data ?? []).map((row) => [row.studentId, row])),
    [data],
  );

  const handleDismissSignal = (studentId: string) => {
    setDismissed(dismissSignalStudent(studentId, today));
  };

  return (
    <section aria-labelledby="admin-pause-returns">
      <div class="mima-admin-section-heading">
        <h2 id="admin-pause-returns">Pause returns</h2>
        <button type="button" onClick={refresh}>Refresh</button>
      </div>
      <p>Current enrollments with a pause ending within {horizon} days, and paused enrollments with missing or past end dates.</p>
      {statusNotice && (
        <p class="mima-pause-banner mima-pause-banner--ok" role="status">
          {statusNotice}
        </p>
      )}
      {pauseEnabled && (
        <section
          class="mima-pause-signals"
          aria-labelledby="admin-break-signals-heading"
          data-testid="break-signals-section"
        >
          <div class="mima-pause-signals-head">
            <h3 id="admin-break-signals-heading">
              Break asked for, no pause set{' '}
              {signals.data && (
                <span class="mima-pause-signal-chip" data-testid="break-signals-count">
                  {totalActiveSignals}
                </span>
              )}
            </h3>
          </div>
          {signals.failed && (
            <AdminReadError label="break requests" status={signals.errorStatus} onRetry={refresh} />
          )}
          {!signals.data ? (
            !signals.failed && <p class="mima-admin-empty" role="status">Checking break requests…</p>
          ) : totalActiveSignals === 0 ? (
            <p class="mima-admin-empty" data-testid="break-signals-empty">No unpaused break requests right now.</p>
          ) : (
            <>
              <div class="mima-pause-signal-filters" role="group" aria-label="Filter break requests">
                <button
                  type="button"
                  aria-pressed={reasonFilter === 'all'}
                  onClick={() => setReasonFilter('all')}
                >
                  All ({totalActiveSignals})
                </button>
                <button
                  type="button"
                  aria-pressed={reasonFilter === 'action_needed'}
                  onClick={() => setReasonFilter('action_needed')}
                >
                  Do today action ({signals.data.counts.actionNeeded})
                </button>
                <button
                  type="button"
                  aria-pressed={reasonFilter === 'missed_and_note'}
                  onClick={() => setReasonFilter('missed_and_note')}
                >
                  Missed 2+ &amp; note ({signals.data.counts.missedAndNote})
                </button>
              </div>
              {activeSignals.length ? (
                <ul class="mima-pause-signal-list">
                  {activeSignals.map((item) => {
                    const person = personByStudent.get(item.studentId);
                    const photos = item.photos?.length ? item.photos : (person?.photos ?? []);
                    const rank = item.rank ?? person?.rank ?? null;
                    const startedOn = item.startedOn ?? person?.startedOn ?? null;
                    return (
                    <li class="mima-pause-signal-card" key={item.studentId}>
                      <div class="mima-pause-signal-info">
                        {personLineEnabled ? (
                          <PersonLine
                            size="sm"
                            name={item.studentName}
                            photos={photos}
                            rank={rank}
                            startedOn={startedOn}
                          >
                            <button
                              type="button"
                              class="mima-admin-link"
                              onClick={() => onSelect({ id: item.studentId, name: item.studentName })}
                            >
                              {item.studentName}
                            </button>
                          </PersonLine>
                        ) : (
                          <button
                            type="button"
                            class="mima-admin-link"
                            onClick={() => onSelect({ id: item.studentId, name: item.studentName })}
                          >
                            {item.studentName}
                          </button>
                        )}
                        <div class="mima-pause-signal-meta">
                          <span class="mima-pause-signal-chip">Break mentioned, no pause set</span>
                          <small>{item.reasonLabel}</small>
                          {item.actionNeededBy && (
                            <small>Due {formatAdminDate(item.actionNeededBy)}</small>
                          )}
                        </div>
                        {item.snippet && <p class="mima-pause-signal-snippet">{item.snippet}</p>}
                        <small>
                          {item.activeEnrollments.map((enr) => enr.className).join(' · ')}
                        </small>
                      </div>
                      <div class="mima-pause-signal-actions">
                        <button
                          type="button"
                          class="mima-pause-primary"
                          onClick={() => setPauseTarget({ id: item.studentId, name: item.studentName })}
                        >
                          Pause student
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDismissSignal(item.studentId)}
                        >
                          Not a break
                        </button>
                      </div>
                    </li>
                    );
                  })}
                </ul>
              ) : (
                <p class="mima-admin-empty">No unpaused break requests right now.</p>
              )}
            </>
          )}
        </section>
      )}
      {failed && <AdminReadError label="pause returns" status={errorStatus} onRetry={refresh} />}
      {data ? <>
        <PauseList title="Returning soon" rows={upcoming} empty="No pauses end in this window." onSelect={onSelect} personLineEnabled={personLineEnabled} />
        <PauseList title="Needs review" rows={review} empty="No paused enrollments need a date check." onSelect={onSelect} personLineEnabled={personLineEnabled} />
      </> : !failed && <AdminLoading label="pause returns" />}
      {pauseEnabled && pauseTarget && (
        <PauseStudentSheet
          student={pauseTarget}
          session={session}
          onClose={() => setPauseTarget(null)}
          onUnauthorized={onUnauthorized}
          onChanged={(message) => {
            setStatusNotice(message);
            refresh();
          }}
        />
      )}
    </section>
  );
}

function PauseList({ title, rows, empty, onSelect, personLineEnabled }: {
  title: string;
  rows: EnrollmentDirectoryRow[];
  empty: string;
  onSelect: SelectStudent;
  personLineEnabled: boolean;
}) {
  return (
    <section class="mima-admin-pause-list" aria-label={title}>
      <h3>{title} <span class="mima-admin-chip">{rows.length}</span></h3>
      {rows.length ? <ul>
        {rows.map((row) => (
          <li class="mima-admin-panel" key={`${row.id}:${row.studentId}`}>
            {personLineEnabled ? (
              <div class="mima-admin-pause-person">
                <PersonLine
                  size="sm"
                  name={row.studentName}
                  photos={row.photos ?? []}
                  rank={row.rank || null}
                  startedOn={row.startedOn ?? null}
                >
                  <button type="button" class="mima-admin-link" onClick={() => onSelect({
                    id: row.studentId, name: row.studentName, enrollmentId: row.id,
                  })}>{row.studentName}</button>
                </PersonLine>
                <small class="mima-admin-pause-class">{row.className}</small>
              </div>
            ) : (
              <div>
                <button type="button" class="mima-admin-link" onClick={() => onSelect({
                  id: row.studentId, name: row.studentName, enrollmentId: row.id,
                })}>{row.studentName}</button>
                <small>{row.className}</small>
              </div>
            )}
            <div class="mima-admin-pause-status">
              <EnrollmentStatusChip row={row} />
              <span>{row.pauseEnd ? <>Pause ends <time dateTime={row.pauseEnd}>{formatAdminDate(row.pauseEnd)}</time></> : 'Pause end date missing'}</span>
            </div>
          </li>
        ))}
      </ul> : <p class="mima-admin-empty">{empty}</p>}
    </section>
  );
}
