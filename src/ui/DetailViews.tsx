import { BrandLockup } from './Header';
// Shared detail-view chrome, Student view, and a re-export of Coach view (v1.4.6).
// Coach view is a superset of Student view. Student view never receives phones,
// admin notes, enrollment internals, coach notes, or Cancelling/Switching status:
// it calls a separate proxy route that only returns student-safe fields.
import { useEffect, useState } from 'preact/hooks';
import { api, NetworkError, type CoachDetail, type StudentFacing } from '../api';
import { formatHeaderDate, yearOf } from '../domain/dates';
import { displayName } from '../domain/roles';
import { modeOf, route, rowById } from '../state/store';
import { studentViewReadOnly } from '../state/rosterMode';
import { BackIcon } from './icons';
import { cachedDetail, detailKey, fetchDetail, putDetail } from '../state/detailPrefetch';
import { StudentSection } from './StudentSection';
import { PausedChip } from './PausedChip';
import { SharedWithYou } from './SharedWithYou';
import { purchaseButtonOn } from '../state/purchaseGate';

export const coachCache = new Map<string, CoachDetail>();
export const studentCache = new Map<string, StudentFacing>();

const MODE_LABEL = { today: 'Today', past: 'Past', future: 'Planned' } as const;

/** The row's date, shown like the roster header (static here). */
export function DateLabel({ date, classLine }: { date: string; classLine?: string | null }) {
  return (
    <div class="dateheader dateheader--static detail__date">
      <span class="dateheader__date">{formatHeaderDate(date)}</span>
      <span class="dateheader__sub">
        {classLine ? `${classLine} · ${MODE_LABEL[modeOf(date)]}` : `${yearOf(date)} · ${MODE_LABEL[modeOf(date)]}`}
      </span>
    </div>
  );
}

export function DetailTop({ title, name, date, classLine }: { title: string; name: string; date: string; classLine?: string | null }) {
  return (
    <div class="detail__top">
      <div class="detail__title">
        <button class="icon-btn" onClick={() => (route.value = { name: 'roster' })} aria-label="Back to roster">
          <BackIcon size={20} />
        </button>
        <BrandLockup />
      </div>
      <div class="detail__heading">
        <h1>{title}</h1>
        <div class="brand__sub">{name}</div>
      </div>
      <DateLabel date={date} classLine={classLine} />
    </div>
  );
}

export function useDetail<T>(rowId: string, load: (id: string) => Promise<T>, cache: Map<string, T>) {
  // v1.10.2: also reads the background prefetch cache (src/state/detailPrefetch.ts) for Students' / Coach view.
  const kind = cache === (coachCache as unknown) ? 'coach' : cache === (studentCache as unknown) ? 'student' : null;
  const key = detailKey(rowId, rowById(rowId)?.studentId);
  const pre = kind ? cachedDetail<T>(kind, key) : null;
  const [data, setData] = useState<T | null>(cache.get(rowId) ?? pre?.data ?? null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = async (shared = false) => {
    try {
      const d = shared && kind ? await fetchDetail(kind, key, () => load(rowId)) : await load(rowId);
      cache.set(rowId, d);
      if (kind) putDetail(kind, key, d);
      setData(d);
      setOffline(false);
      setError(null);
    } catch (err) {
      if (err instanceof NetworkError) setOffline(true);
      else setError(err instanceof Error ? err.message : 'Could not load details.');
    }
  };
  useEffect(() => {
    void refresh(true);
  }, [rowId]);
  return { data, offline, error, refresh: () => refresh(false), setData };
}

// ---------------- Student view ----------------

export function StudentView({ rowId }: { rowId: string }) {
  const row = rowById(rowId);
  const { data, offline } = useDetail(rowId, (id) => api.getStudentFacing(id), studentCache);
  if (!row) return <MissingRow />;
  const name = displayName(row.studentName, row.role);
  return (
    <div class="detail">
      <DetailTop title="Students' View" name={name} date={row.date} />
      <div class="detail__panel">
        <PausedChip row={row} />
        <StudentSection row={row} data={data} offline={offline} readOnly={studentViewReadOnly.value} purchase={purchaseButtonOn.value} />
        <SharedWithYou studentId={row.studentId} />
      </div>
    </div>
  );
}

export function MissingRow() {
  return (
    <div class="detail">
      <div class="loading">
        <div style={{ textAlign: 'center' }}>
          <p>That student is no longer on today’s roster.</p>
          <button class="btn btn--dark" onClick={() => (route.value = { name: 'roster' })}>
            Back to roster
          </button>
        </div>
      </div>
    </div>
  );
}

export { CoachView } from './CoachView';
