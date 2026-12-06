import { useEffect, useRef, useState } from 'preact/hooks';
import type { AdminSession } from './api';
import { AdminRequestError } from './api';
import { formatAdminDate } from './adminDates';
import { AdminLoading } from './AdminReadState';
import {
  PAUSE_BILLING_REMINDER,
  formatShortPauseDate,
  validatePauseDates,
  type PauseApplyResponse,
  type PausePreviewResponse,
} from './pauseStudentTypes';
import {
  PauseStudentPostError,
  applyPauseStudent,
  fetchPausePreview,
  makePauseRequestId,
  undoPauseStudent,
} from './usePauseStudent';
import './pause-student.css';

export interface PauseStudentSheetProps {
  student: { id: string; name: string };
  session: AdminSession;
  onClose: () => void;
  onUnauthorized: () => void;
  onChanged?: (message: string) => void;
}

export function PauseStudentSheet({
  student,
  session,
  onClose,
  onUnauthorized,
  onChanged,
}: PauseStudentSheetProps) {
  const [preview, setPreview] = useState<PausePreviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [queryParams, setQueryParams] = useState<{
    after?: string;
    until?: string;
    enrollmentIds?: string[];
  }>({});
  const [afterDate, setAfterDate] = useState<string>('');
  const [untilDate, setUntilDate] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<string[] | undefined>(undefined);
  const [confirmOverCap, setConfirmOverCap] = useState(false);
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [applied, setApplied] = useState<PauseApplyResponse | null>(null);
  const [undoPin, setUndoPin] = useState('');
  const [undoing, setUndoing] = useState(false);
  const [undoneMessage, setUndoneMessage] = useState<string | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const requestIdRef = useRef(makePauseRequestId());

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (queryParams.enrollmentIds !== undefined && queryParams.enrollmentIds.length === 0) {
      setLoadError('Select at least one class to pause.');
      setLoading(false);
      return;
    }
    if (queryParams.after && queryParams.until && preview?.asOf) {
      const check = validatePauseDates(queryParams.after, queryParams.until, preview.asOf);
      if (!check.ok) {
        setLoadError(check.message);
        setLoading(false);
        return;
      }
    }
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    fetchPausePreview(
      session,
      {
        studentId: student.id,
        after: queryParams.after,
        until: queryParams.until,
        enrollmentIds: queryParams.enrollmentIds,
      },
      { signal: controller.signal },
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setPreview(data);
        setAfterDate(data.pauseStartsAfter);
        setUntilDate(data.pauseEnds);
        setSelectedIds(data.selectedEnrollmentIds);
        setConfirmOverCap(false);
        setSubmitError(null);
        requestIdRef.current = makePauseRequestId();
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof AdminRequestError && (error.status === 401 || error.status === 403)) {
          onUnauthorized();
          return;
        }
        setLoadError(
          error instanceof AdminRequestError && error.status === 409
            ? 'This student has no active enrollments to pause.'
            : 'Could not load pause preview. Check the dates and try again.',
        );
        setLoading(false);
      });
    return () => controller.abort();
  }, [student.id, queryParams.after, queryParams.until, queryParams.enrollmentIds?.join(','), reloadTick]);

  const toggleEnrollment = (id: string) => {
    const current = selectedIds ?? preview?.selectedEnrollmentIds ?? [];
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    setSelectedIds(next);
    setQueryParams((prev) => ({
      after: (prev.after ?? afterDate) || undefined,
      until: (prev.until ?? untilDate) || undefined,
      enrollmentIds: next,
    }));
  };

  const changeAfterDate = (value: string) => {
    setAfterDate(value);
    setQueryParams((prev) => ({ ...prev, after: value || undefined, until: (prev.until ?? untilDate) || undefined }));
  };

  const changeUntilDate = (value: string) => {
    setUntilDate(value);
    setQueryParams((prev) => ({ ...prev, after: (prev.after ?? afterDate) || undefined, until: value || undefined }));
  };

  const handleCopyDraft = async () => {
    if (!preview?.draftText) return;
    try {
      await navigator.clipboard?.writeText(preview.draftText);
      setCopiedDraft(true);
    } catch {
      setCopiedDraft(false);
    }
  };

  const handleApply = async (event: Event) => {
    event.preventDefault();
    if (!preview || !preview.canWrite || submitting) return;
    if (preview.overCap && !confirmOverCap) {
      setSubmitError('Please tick the confirmation box for this long or large pause.');
      return;
    }
    const enteredPin = pin.trim();
    setPin('');
    if (!/^\d{4,8}$/.test(enteredPin)) {
      setSubmitError('Enter your numeric personal PIN to save.');
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const response = await applyPauseStudent(session, {
        studentId: student.id,
        enrollmentIds: preview.selectedEnrollmentIds,
        pauseStartsAfter: preview.pauseStartsAfter,
        pauseEnds: preview.pauseEnds,
        pin: enteredPin,
        requestId: requestIdRef.current,
        confirmOverCap,
      });
      setApplied(response);
      onChanged?.(response.summary);
    } catch (error: unknown) {
      if (error instanceof AdminRequestError && error.status === 401) {
        onUnauthorized();
        return;
      }
      if (error instanceof PauseStudentPostError) {
        setSubmitError(error.message);
      } else {
        setSubmitError('Could not save pause right now.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndo = async (event: Event) => {
    event.preventDefault();
    if (!applied || undoing) return;
    const enteredPin = undoPin.trim();
    setUndoPin('');
    if (!/^\d{4,8}$/.test(enteredPin)) {
      setSubmitError('Enter your numeric personal PIN to undo.');
      return;
    }
    setUndoing(true);
    setSubmitError(null);
    try {
      const response = await undoPauseStudent(session, {
        requestId: applied.requestId,
        pin: enteredPin,
      });
      const msg = `Pause undone (${response.restoredEnrollments} enrollment${response.restoredEnrollments === 1 ? '' : 's'}, ${response.restoredRows} row${response.restoredRows === 1 ? '' : 's'} restored).`;
      setUndoneMessage(msg);
      setApplied(null);
      setReloadTick((value) => value + 1);
      onChanged?.(msg);
    } catch (error: unknown) {
      if (error instanceof PauseStudentPostError) {
        setSubmitError(error.message);
      } else {
        setSubmitError('Could not undo pause right now.');
      }
    } finally {
      setUndoing(false);
    }
  };

  return (
    <div
      class="mima-pause-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mima-pause-sheet-title"
      data-testid="pause-student-sheet"
    >
      <div class="mima-pause-sheet">
        <div class="mima-pause-sheet-head">
          <div>
            <h2 id="mima-pause-sheet-title">Pause student</h2>
            <p class="mima-pause-student-name">{preview?.studentName ?? student.name}</p>
          </div>
          <button type="button" class="mima-pause-close" aria-label="Close pause student" onClick={onClose}>
            Close
          </button>
        </div>

        {undoneMessage && (
          <p class="mima-pause-banner mima-pause-banner--ok" role="status">
            {undoneMessage}
          </p>
        )}

        {applied ? (
          <div class="mima-pause-done" data-testid="pause-student-applied">
            <p class="mima-pause-banner mima-pause-banner--ok" role="status">
              Pause saved. {applied.summary}
            </p>
            <p class="mima-pause-meta">
              Updated {applied.updatedEnrollments} enrollment{applied.updatedEnrollments === 1 ? '' : 's'} · Hid{' '}
              {applied.hiddenRows} row{applied.hiddenRows === 1 ? '' : 's'}
              {applied.alreadyHiddenRows > 0 ? ` · ${applied.alreadyHiddenRows} already hidden` : ''}
              {applied.markedRowsUntouched > 0 ? ` · ${applied.markedRowsUntouched} marked left alone` : ''}
            </p>
            <p class="mima-pause-billing">{applied.billingReminder}</p>
            <form class="mima-pause-undo-form" onSubmit={handleUndo}>
              <label>
                Personal PIN to undo (within 10 min)
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={undoPin}
                  onInput={(event) => setUndoPin(event.currentTarget.value)}
                  placeholder="Enter PIN"
                />
              </label>
              <div class="mima-pause-actions">
                <button type="submit" disabled={undoing}>
                  {undoing ? 'Undoing…' : 'Undo pause'}
                </button>
                <button type="button" onClick={onClose}>Done</button>
              </div>
            </form>
            {submitError && <p class="mima-pause-error" role="alert">{submitError}</p>}
          </div>
        ) : (
          <div class="mima-pause-body">
            {preview && (
              <fieldset class="mima-pause-fieldset">
                <legend>Classes to pause</legend>
                <div class="mima-pause-check-list">
                  {preview.enrollments.map((item) => {
                    const checked = (selectedIds ?? preview.selectedEnrollmentIds).includes(item.id);
                    return (
                      <label key={item.id} class="mima-pause-check-row">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleEnrollment(item.id)}
                        />
                        <span>
                          <strong>{item.className}</strong>
                          <small>
                            {item.day || 'Day not recorded'} · {item.status}
                            {item.pauseEnd ? ` · Current pause ends ${formatAdminDate(item.pauseEnd)}` : ''}
                          </small>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}

            <div class="mima-pause-dates">
              <label>
                Last class before the break
                <input
                  type="date"
                  aria-label="Last class before the break"
                  value={afterDate}
                  onChange={(event) => changeAfterDate(event.currentTarget.value)}
                />
              </label>
              <label>
                First class back
                <input
                  type="date"
                  aria-label="First class back"
                  value={untilDate}
                  onChange={(event) => changeUntilDate(event.currentTarget.value)}
                />
              </label>
            </div>

            {loading && <AdminLoading label="pause preview" />}
            {loadError && <p class="mima-pause-error" role="alert">{loadError}</p>}

            {preview && !loading && !loadError && (
              <>
                <section class="mima-pause-preview" aria-label="Pause preview" data-testid="pause-preview-box">
                  <h3>Preview</h3>
                  <p class="mima-pause-summary">{preview.summary}</p>

                  <div class="mima-pause-rows-group">
                    <h4>Future unmarked rows to hide ({preview.rowsToHide.length})</h4>
                    {preview.rowsToHide.length ? (
                      <ul class="mima-pause-row-list">
                        {preview.rowsToHide.map((row) => (
                          <li key={row.id}>
                            <span>{formatShortPauseDate(row.date)}</span>
                            <span>{row.className}</span>
                            <small>{row.detail || 'Unmarked'} → Hidden by Coach</small>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p class="mima-pause-muted">No future unmarked rows in this range will be hidden.</p>
                    )}
                  </div>

                  {preview.alreadyHiddenRows.length > 0 && (
                    <div class="mima-pause-rows-group">
                      <h4>Already hidden ({preview.alreadyHiddenRows.length})</h4>
                      <ul class="mima-pause-row-list">
                        {preview.alreadyHiddenRows.map((row) => (
                          <li key={row.id}>
                            <span>{formatShortPauseDate(row.date)}</span>
                            <span>{row.className}</span>
                            <small>Already hidden (no change)</small>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {preview.markedRowsUntouched.length > 0 && (
                    <div class="mima-pause-rows-group mima-pause-rows-group--marked">
                      <h4>Already marked — left alone ({preview.markedRowsUntouched.length})</h4>
                      <ul class="mima-pause-row-list">
                        {preview.markedRowsUntouched.map((row) => (
                          <li key={row.id}>
                            <span>{formatShortPauseDate(row.date)}</span>
                            <span>{row.className}</span>
                            <small>Marked {row.mark === 'present' ? 'Present' : 'Absent'} (never hidden)</small>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>

                <p class="mima-pause-billing">{preview.billingReminder || PAUSE_BILLING_REMINDER}</p>

                <section class="mima-pause-draft" aria-label="Draft confirmation text">
                  <div class="mima-pause-draft-head">
                    <h3>Draft text (copy only — nothing is sent)</h3>
                    <button type="button" onClick={handleCopyDraft}>
                      {copiedDraft ? 'Copied draft' : 'Copy draft'}
                    </button>
                  </div>
                  <textarea readOnly rows={3} aria-label="Draft confirmation text" value={preview.draftText} />
                </section>

                {preview.overCap && (
                  <div class="mima-pause-cap-warn" role="alert" data-testid="pause-over-cap">
                    <strong>Large or long pause — extra check required</strong>
                    <ul>
                      {preview.capReasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                    {preview.canWrite && (
                      <label class="mima-pause-check-row">
                        <input
                          type="checkbox"
                          checked={confirmOverCap}
                          onChange={(event) => setConfirmOverCap(event.currentTarget.checked)}
                        />
                        <span>I have checked these dates and want to save this pause.</span>
                      </label>
                    )}
                  </div>
                )}

                {preview.canWrite ? (
                  <form class="mima-pause-submit-form" onSubmit={handleApply}>
                    <label>
                      Your personal PIN (TEST base write — never deletes rows)
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        value={pin}
                        onInput={(event) => setPin(event.currentTarget.value)}
                        placeholder="Enter PIN"
                      />
                    </label>
                    {submitError && <p class="mima-pause-error" role="alert">{submitError}</p>}
                    <div class="mima-pause-actions">
                      <button
                        type="submit"
                        class="mima-pause-primary"
                        disabled={submitting || (preview.overCap && !confirmOverCap)}
                      >
                        {submitting ? 'Saving pause…' : 'Save pause'}
                      </button>
                      <button type="button" onClick={onClose}>Cancel</button>
                    </div>
                  </form>
                ) : (
                  <p class="mima-pause-readonly" data-testid="pause-readonly-note">
                    Preview only — saving pauses is turned off on this site.
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
