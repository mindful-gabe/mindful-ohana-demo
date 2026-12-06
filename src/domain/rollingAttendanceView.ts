import { toCsv } from '../domain/officePrint';
import type {
  RollingAttendanceFilters,
  RollingAttendanceReport,
  RollingClassSession,
  RollingClassSummary,
  RollingCleanupRow,
  RollingCreateRow,
  RollingPausedItem,
  RollingProtectedRow,
  RollingSpotsFilter,
} from '../admin/rollingAttendanceTypes';

export const EMPTY_ROLLING_FILTERS: RollingAttendanceFilters = {
  week: '',
  day: '',
  classId: '',
  detail: '',
  spots: '',
  search: '',
};

function normalizeQuery(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

function matchesSpots(
  spotsFilter: RollingSpotsFilter,
  capacity: number | null,
  openSpots: number | null,
  overCapacityBy: number,
): boolean {
  if (!spotsFilter) return true;
  if (capacity === null || openSpots === null) return false;
  if (spotsFilter === 'open') return openSpots > 0;
  if (spotsFilter === 'full-or-over') return openSpots <= 0;
  if (spotsFilter === 'over') return overCapacityBy > 0;
  return true;
}

export function spotStatusBadge(
  capacity: number | null,
  spotCount: number,
  openSpots: number | null,
  overCapacityBy: number,
): { label: string; tone: 'open' | 'full' | 'over' | 'unknown' } {
  if (capacity === null || openSpots === null) {
    return { label: `${spotCount} expected · capacity not set`, tone: 'unknown' };
  }
  if (overCapacityBy > 0) {
    return { label: `${spotCount} / ${capacity} · Over by ${overCapacityBy}`, tone: 'over' };
  }
  if (openSpots === 0) {
    return { label: `${spotCount} / ${capacity} · Full`, tone: 'full' };
  }
  return {
    label: `${spotCount} / ${capacity} · ${openSpots} ${openSpots === 1 ? 'spot' : 'spots'} open`,
    tone: 'open',
  };
}

export function availableRollingDetails(report: RollingAttendanceReport): string[] {
  const details = new Set<string>();
  for (const c of report.creates) if (c.detail) details.add(c.detail);
  for (const r of report.protectedRows) if (r.detail) details.add(r.detail);
  for (const r of report.cleanupCandidates) if (r.detail) details.add(r.detail);
  for (const s of report.sessions) for (const r of s.rows) if (r.detail) details.add(r.detail);
  return [...details].sort((a, b) => a.localeCompare(b));
}

export function filterRollingClasses(
  classes: readonly RollingClassSummary[],
  filters: RollingAttendanceFilters,
): RollingClassSummary[] {
  const q = normalizeQuery(filters.search);
  return classes.filter((cls) => {
    if (filters.day && cls.day !== filters.day) return false;
    if (filters.classId && cls.id !== filters.classId) return false;
    if (!matchesSpots(filters.spots, cls.capacity, cls.openSpots, cls.overCapacityBy)) return false;
    if (q && !normalizeQuery(cls.name).includes(q) && !normalizeQuery(cls.day).includes(q)) return false;
    return true;
  });
}

export function filterRollingSessions(
  sessions: readonly RollingClassSession[],
  filters: RollingAttendanceFilters,
): RollingClassSession[] {
  const q = normalizeQuery(filters.search);
  return sessions.filter((session) => {
    if (filters.week && session.week !== filters.week) return false;
    if (filters.day && session.day !== filters.day) return false;
    if (filters.classId && session.classId !== filters.classId) return false;
    if (!matchesSpots(filters.spots, session.capacity, session.openSpots, session.overCapacityBy)) return false;
    if (filters.detail && !session.rows.some((r) => r.detail === filters.detail)) return false;
    if (q) {
      const classHit = normalizeQuery(session.className).includes(q) || normalizeQuery(session.day).includes(q);
      const studentHit = session.rows.some((r) => normalizeQuery(r.studentName).includes(q));
      if (!classHit && !studentHit) return false;
    }
    return true;
  });
}

export function filterRollingCreates(
  creates: readonly RollingCreateRow[],
  filters: RollingAttendanceFilters,
): RollingCreateRow[] {
  const q = normalizeQuery(filters.search);
  return creates.filter((row) => {
    if (filters.week && row.week !== filters.week) return false;
    if (filters.day && row.day !== filters.day) return false;
    if (filters.classId && row.classId !== filters.classId) return false;
    if (filters.detail && row.detail !== filters.detail) return false;
    if (q && !normalizeQuery(row.studentName).includes(q) && !normalizeQuery(row.className).includes(q)) return false;
    return true;
  });
}

export function filterRollingProtected(
  rows: readonly RollingProtectedRow[],
  filters: RollingAttendanceFilters,
): RollingProtectedRow[] {
  const q = normalizeQuery(filters.search);
  return rows.filter((row) => {
    if (filters.week && row.week !== filters.week) return false;
    if (filters.day && row.day !== filters.day) return false;
    if (filters.classId && row.classId !== filters.classId) return false;
    if (filters.detail && row.detail !== filters.detail) return false;
    if (q
      && !normalizeQuery(row.studentName).includes(q)
      && !normalizeQuery(row.className).includes(q)
      && !normalizeQuery(row.reason).includes(q)) return false;
    return true;
  });
}

export function filterRollingCleanup(
  rows: readonly RollingCleanupRow[],
  filters: RollingAttendanceFilters,
): RollingCleanupRow[] {
  const q = normalizeQuery(filters.search);
  return rows.filter((row) => {
    if (filters.week && row.week !== filters.week) return false;
    if (filters.day && row.day !== filters.day) return false;
    if (filters.classId && row.classId !== filters.classId) return false;
    if (filters.detail && row.detail !== filters.detail) return false;
    if (q
      && !normalizeQuery(row.studentName).includes(q)
      && !normalizeQuery(row.className).includes(q)
      && !normalizeQuery(row.reason).includes(q)) return false;
    return true;
  });
}

export function filterRollingPaused(
  paused: readonly RollingPausedItem[],
  filters: RollingAttendanceFilters,
): RollingPausedItem[] {
  const q = normalizeQuery(filters.search);
  return paused.filter((item) => {
    if (filters.day && item.day !== filters.day) return false;
    if (filters.classId && item.classId !== filters.classId) return false;
    if (q && !normalizeQuery(item.studentName).includes(q) && !normalizeQuery(item.className).includes(q)) return false;
    return true;
  });
}

const csvSafe = (value: unknown) => (typeof value === 'string' && /^\s*[=+\-@]/.test(value) ? `'${value}` : value);

export function rollingCreatesCsv(report: RollingAttendanceReport, rows = report.creates): string {
  return toCsv([
    ['As of', 'Window', 'Date', 'Day', 'Week', 'Class', 'Student', 'Attendance detail', 'Pause end', 'Enrollment ID'],
    ...rows.map((r) => [
      report.asOf,
      `${report.window.from}..${report.window.to}`,
      r.date,
      r.day,
      r.week,
      r.className,
      r.studentName,
      r.detail,
      r.pauseEnd ?? '',
      r.enrollmentId,
    ]),
  ].map((row) => row.map(csvSafe)));
}

export function rollingCleanupCsv(report: RollingAttendanceReport, rows = report.cleanupCandidates): string {
  return toCsv([
    ['As of', 'Window', 'Row ID', 'Date', 'Day', 'Week', 'Class', 'Student', 'Attendance detail', 'Dry-run tag reason'],
    ...rows.map((r) => [
      report.asOf,
      `${report.window.from}..${report.window.to}`,
      r.rowId,
      r.date,
      r.day,
      r.week,
      r.className,
      r.studentName,
      r.detail,
      r.reason,
    ]),
  ].map((row) => row.map(csvSafe)));
}

/** dry-run Markdown summary (draft text only — never sent automatically). */
export function rollingMarkdownSummary(report: RollingAttendanceReport): string {
  const lines: string[] = [
    `# Rolling 3-Week Attendance Dry Run (${report.window.from} to ${report.window.to})`,
    `As of ${report.asOf} (HST) · Read-only preview (no writes, no deletes, no sends)`,
    '',
    '## Totals',
    `- Enrollments in generator view: ${report.counts.enrollments}`,
    `- Existing rows in window: ${report.counts.existingInWindow}${report.counts.taggedIgnored ? ` (${report.counts.taggedIgnored} tagged ignored)` : ''}`,
    `- Would create: ${report.counts.create}`,
    `- Kept protected: ${report.counts.keptProtected}`,
    `- Kept unchanged (Revision 2 KEEP_UNCHANGED): ${report.counts.keptUnchanged}`,
    `- Cleanup dry run (would tag): ${report.counts.wouldTag} (cap ${report.counts.tagCap}${report.counts.overTagCap ? ' — OVER CAP' : ''})`,
    `- Skipped: ${report.counts.skippedExists} existing, ${report.counts.skippedClosed} closed, ${report.counts.skippedPaused} paused, ${report.counts.skippedBeforeFirstDay} before first day, ${report.counts.skippedAfterLastDay} after last day`,
    `- Plan problems: ${report.counts.problems}`,
  ];

  if (report.warnings.length > 0) {
    lines.push('', '## Warnings', ...report.warnings.map((w) => `- ${w}`));
  }

  if (report.closed.length > 0) {
    lines.push(
      '',
      '## Closures applied',
      ...report.closed.map((c) => `- ${c.date}: ${c.title}${c.scope === 'class' && c.className ? ` (${c.className})` : ''}`),
    );
  }

  if (report.classes.length > 0) {
    lines.push('', '## Per-class spots & 3-week counts');
    for (const cls of report.classes) {
      const badge = spotStatusBadge(cls.capacity, cls.activeSpotCount, cls.openSpots, cls.overCapacityBy);
      const leaving = cls.leavingCount > 0 ? ` · ${cls.leavingCount} leaving soon (not counted)` : '';
      lines.push(`- ${cls.name} (${cls.day || 'Day unset'}): ${badge.label}${leaving} · +${cls.createCount} to create, ${cls.existingCount} existing, ${cls.protectedCount} protected`);
    }
  }

  const keptEntries = Object.entries(report.keptSummary).sort(([a], [b]) => a.localeCompare(b));
  if (keptEntries.length > 0) {
    lines.push('', '## Protected rows by reason', ...keptEntries.map(([reason, count]) => `- ${reason}: ${count}`));
  }

  const tagEntries = Object.entries(report.tagReasonSummary).sort(([a], [b]) => a.localeCompare(b));
  if (tagEntries.length > 0) {
    lines.push('', '## Cleanup dry run by reason (would tag, not delete)', ...tagEntries.map(([reason, count]) => `- ${reason}: ${count}`));
  }

  if (report.paused.length > 0) {
    lines.push(
      '',
      '## Paused enrollments',
      ...report.paused.map((p) => `- ${p.studentName} (${p.className}): ${p.status} · after ${p.pauseStarts ?? '—'} until ${p.pauseEnds ?? 'open-ended'} · skipped ${p.skippedDates.length ? p.skippedDates.join(', ') : 'none'}`),
    );
  }

  if (report.problems.length > 0) {
    lines.push(
      '',
      '## Plan problems',
      ...report.problems.map((p) => `- ${p.enrollmentId}${p.studentName ? ` (${p.studentName})` : ''}: ${p.why}`),
    );
  }

  return lines.join('\n');
}
