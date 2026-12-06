import { useMemo, useState } from 'preact/hooks';
import { todayInStudioTz } from '../domain/dates';
import {
  BILLING_JOBS_CONFIG,
  buildJobReviewSummary,
  checkSparkLabel,
  computeSuggestedMonthlyCents,
  formatDollars,
  isMoneyJob,
  matchesConfirmPhrase,
  pastDueCardWarning,
  requiredConfirmPhrase,
  type BillingJob,
  type BillingJobPayload,
  type BillingJobType,
} from '../shared/billingJobs';
import type { AdminSession } from './api';
import { AdminLoading, AdminReadError } from './AdminReadState';
import {
  BillingJobsActionError,
  createBillingRequestId,
  postBillingJobAction,
  type BillingJobActionResponse,
  type BillingJobDraftResponse,
} from './billingJobsApi';
import type { AdminRateCardResult } from './rateCardTypes';
import type { AdminBilling } from './types';
import { useAdminResource } from './useAdminResource';
import { useBillingJobsList } from './useBillingJobs';
import './billing-jobs.css';

type JobFilter = 'all' | 'queued' | 'needs_person' | 'done' | 'draft';

const JOB_FILTERS: readonly { id: JobFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'queued', label: 'Queued' },
  { id: 'needs_person', label: 'Needs a person' },
  { id: 'done', label: 'Done' },
  { id: 'draft', label: 'Drafts' },
];

function parseDollarsToCents(input: string): number | null {
  const clean = input.trim().replace(/[$,\s]/g, '');
  if (!clean) return null;
  const num = Number(clean);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function BillingJobSetup({
  billing,
  session,
  writable,
  onUnauthorized,
  onJobSaved,
}: {
  billing: AdminBilling;
  session: AdminSession;
  writable: boolean;
  onUnauthorized: () => void;
  onJobSaved: (openJobsTab: boolean) => void;
}) {
  const rateCard = useAdminResource<AdminRateCardResult>('rate-card', session, 0, onUnauthorized, true);

  const [jobType, setJobType] = useState<BillingJobType>('create_membership');
  const [studentQuery, setStudentQuery] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string>(() => billing.students[0]?.id ?? '');
  const [selectedEnrollmentIds, setSelectedEnrollmentIds] = useState<string[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [payerName, setPayerName] = useState('');
  const [monthlyDollars, setMonthlyDollars] = useState('');
  const [siblingDiscount, setSiblingDiscount] = useState(false);
  const [scholarshipPercent, setScholarshipPercent] = useState('0');
  const [startDate, setStartDate] = useState(() => todayInStudioTz());
  const [billDay, setBillDay] = useState('1');
  const [sparkLabel, setSparkLabel] = useState('');
  const [sparkNotes, setSparkNotes] = useState('');
  const [sendCardLink, setSendCardLink] = useState(true);
  const [isPastDue, setIsPastDue] = useState(false);
  const [pastDueDollars, setPastDueDollars] = useState('');
  const [requestId, setRequestId] = useState(() => createBillingRequestId());

  const [draftJob, setDraftJob] = useState<BillingJob | null>(null);
  const [approveOpen, setApproveOpen] = useState(false);
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const matchingStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    const list = billing.students.filter((s) => !q || s.name.toLowerCase().includes(q));
    return list.slice(0, BILLING_JOBS_CONFIG.maxOptionsPerGroup);
  }, [billing.students, studentQuery]);

  const selectedStudent = useMemo(
    () => billing.students.find((s) => s.id === selectedStudentId) ?? null,
    [billing.students, selectedStudentId],
  );

  const studentEnrollments = useMemo(() => {
    if (!selectedStudent?.memberships) return [];
    const seen = new Map<string, { id: string; className: string; status: string }>();
    for (const m of selectedStudent.memberships) {
      for (const e of m.enrollments) {
        if (!seen.has(e.id)) seen.set(e.id, { id: e.id, className: e.className, status: e.status });
      }
    }
    return [...seen.values()];
  }, [selectedStudent]);

  const selectedPlan = useMemo(
    () => rateCard.data?.plans.find((p) => p.id === selectedPlanId) ?? null,
    [rateCard.data, selectedPlanId],
  );

  const listRateCents = selectedPlan?.monthlyRate != null ? Math.round(selectedPlan.monthlyRate * 100) : null;
  const suggestedCents = useMemo(
    () =>
      computeSuggestedMonthlyCents({
        listRateCents,
        siblingDiscount,
        scholarshipPercent: Number(scholarshipPercent) || 0,
      }),
    [listRateCents, siblingDiscount, scholarshipPercent],
  );

  const effectiveMonthlyCents = useMemo(() => {
    const typed = parseDollarsToCents(monthlyDollars);
    return typed !== null ? typed : suggestedCents;
  }, [monthlyDollars, suggestedCents]);

  const labelCheck = useMemo(() => checkSparkLabel(sparkLabel, sparkNotes), [sparkLabel, sparkNotes]);

  const payloadPreview: BillingJobPayload = useMemo(() => {
    const parsedBillDay = Number(billDay);
    const safeBillDay =
      Number.isInteger(parsedBillDay) &&
      parsedBillDay >= BILLING_JOBS_CONFIG.minBillDay &&
      parsedBillDay <= BILLING_JOBS_CONFIG.maxBillDay
        ? parsedBillDay
        : null;
    return {
      type: jobType,
      membershipId: selectedStudent?.memberships?.[0]?.id ?? null,
      studentIds: selectedStudent ? [selectedStudent.id] : [],
      studentNames: selectedStudent ? [selectedStudent.name] : [],
      enrollmentIds: selectedEnrollmentIds,
      enrollmentLabels: studentEnrollments
        .filter((e) => selectedEnrollmentIds.includes(e.id))
        .map((e) => e.className),
      planName: selectedPlan?.name ?? '',
      payerName: payerName.trim(),
      monthlyRateCents: effectiveMonthlyCents,
      listRateCents,
      siblingDiscount,
      scholarshipPercent: Math.min(100, Math.max(0, Math.round(Number(scholarshipPercent) || 0))),
      startDate: startDate || null,
      billDay: safeBillDay,
      sparkLabel: sparkLabel.trim(),
      sparkNotes: sparkNotes.trim(),
      sendCardLink: sendCardLink || jobType === 'send_card_link',
      autocharge: false,
      isPastDue,
      pastDueCents: parseDollarsToCents(pastDueDollars),
      downPaymentCents: 0,
    };
  }, [
    jobType,
    selectedStudent,
    selectedEnrollmentIds,
    studentEnrollments,
    selectedPlan,
    payerName,
    effectiveMonthlyCents,
    listRateCents,
    siblingDiscount,
    scholarshipPercent,
    startDate,
    billDay,
    sparkLabel,
    sparkNotes,
    sendCardLink,
    isPastDue,
    pastDueDollars,
  ]);

  const reviewSummary = useMemo(() => buildJobReviewSummary(payloadPreview), [payloadPreview]);
  const pastDueWarning = useMemo(() => pastDueCardWarning(payloadPreview), [payloadPreview]);
  const expectedPhrase = useMemo(() => requiredConfirmPhrase(payloadPreview), [payloadPreview]);
  const moneyFlag = useMemo(() => isMoneyJob(payloadPreview), [payloadPreview]);

  const moveOverflowToNotes = () => {
    if (labelCheck.valid) return;
    setSparkLabel(labelCheck.trimmedLabel);
    setSparkNotes(labelCheck.mergedNotes);
  };

  async function saveDraft(): Promise<BillingJob | null> {
    setError(null);
    setNotice(null);
    if (!labelCheck.valid) {
      setError(`Spark label is ${labelCheck.length} characters (max ${BILLING_JOBS_CONFIG.maxLabelLength}). Tap "Move overflow to notes" first.`);
      return null;
    }
    setBusy(true);
    try {
      const res = await postBillingJobAction<BillingJobDraftResponse>(
        'draft',
        { ...payloadPreview, clientRequestId: requestId },
        session,
      );
      setDraftJob(res.job);
      setNotice(res.duplicate ? 'Existing draft loaded (same request ID).' : 'Draft saved. No Spark job queued yet.');
      onJobSaved(false);
      return res.job;
    } catch (e) {
      setError(e instanceof BillingJobsActionError ? e.message : 'Could not save billing job draft.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveSubmit(event: Event) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!matchesConfirmPhrase(confirmPhrase, expectedPhrase)) {
      setError(`Type "${expectedPhrase}" to confirm.`);
      return;
    }
    if (!/^\d{4}$/.test(pin.trim())) {
      setError('Enter your 4-digit personal PIN.');
      return;
    }
    const jobToApprove = draftJob ?? (await saveDraft());
    if (!jobToApprove) return;

    setBusy(true);
    const submittedPin = pin.trim();
    setPin('');
    try {
      await postBillingJobAction<BillingJobActionResponse>(
        `${encodeURIComponent(jobToApprove.id)}/approve`,
        { pin: submittedPin, confirmPhrase: confirmPhrase.trim() },
        session,
      );
      setApproveOpen(false);
      setConfirmPhrase('');
      setDraftJob(null);
      setRequestId(createBillingRequestId());
      setNotice('Approved and queued for Spark Bot (TEST dry run).');
      onJobSaved(true);
    } catch (e) {
      setError(e instanceof BillingJobsActionError ? e.message : 'Could not approve billing job.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="mima-admin-panel" aria-labelledby="billing-job-setup-heading" data-testid="billing-job-setup">
      <h3 id="billing-job-setup-heading">Set up / change Spark membership</h3>
      <div class="mima-bj-banner" role="note" data-testid="billing-jobs-dryrun-banner">
        <strong>TEST dry run:</strong> Approved jobs are logged for Spark Bot to read only. Nothing is charged, texted, or written to LIVE Airtable.
      </div>
      {!writable && (
        <div class="mima-bj-warning" role="alert">
          Billing job writes are disabled on this site (read-only view).
        </div>
      )}

      <div class="mima-bj-form">
        <div>
          <span class="mima-bj-counter">Job type</span>
          <div class="mima-bj-type-group" role="group" aria-label="Billing job type">
            {BILLING_JOBS_CONFIG.jobTypes.map((t) => (
              <button
                key={t}
                type="button"
                class="mima-bj-pill"
                data-testid={`bj-type-${t}`}
                aria-pressed={jobType === t}
                onClick={() => {
                  setJobType(t);
                  setDraftJob(null);
                  setRequestId(createBillingRequestId());
                }}
              >
                {BILLING_JOBS_CONFIG.jobTypeLabels[t]}
              </button>
            ))}
          </div>
        </div>

        <div class="mima-bj-grid">
          <div class="mima-bj-field">
            <label for="bj-student-search">Find student</label>
            <input
              id="bj-student-search"
              type="search"
              placeholder="Type a student name…"
              value={studentQuery}
              onInput={(e) => setStudentQuery((e.currentTarget as HTMLInputElement).value)}
            />
            <div class="mima-bj-matches" role="group" aria-label="Matching students">
              {matchingStudents.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  class="mima-bj-pill"
                  data-testid={`bj-student-${s.id}`}
                  aria-pressed={selectedStudentId === s.id}
                  onClick={() => {
                    setSelectedStudentId(s.id);
                    setSelectedEnrollmentIds([]);
                    setDraftJob(null);
                  }}
                >
                  {s.name}
                </button>
              ))}
            </div>
          </div>

          <div class="mima-bj-field">
            <label for="bj-payer">Payer (guardian)</label>
            <input
              id="bj-payer"
              type="text"
              data-testid="bj-payer-input"
              placeholder="Example Guardian"
              value={payerName}
              onInput={(e) => {
                setPayerName((e.currentTarget as HTMLInputElement).value);
                setDraftJob(null);
              }}
            />
          </div>
        </div>

        {studentEnrollments.length > 0 && (
          <div>
            <span class="mima-bj-counter">Covered enrollments</span>
            <div class="mima-bj-type-group">
              {studentEnrollments.map((enr) => {
                const checked = selectedEnrollmentIds.includes(enr.id);
                return (
                  <label key={enr.id} class="mima-bj-check">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const on = (e.currentTarget as HTMLInputElement).checked;
                        setSelectedEnrollmentIds((prev) => (on ? [...prev, enr.id] : prev.filter((id) => id !== enr.id)));
                        setDraftJob(null);
                      }}
                    />
                    {enr.className} ({enr.status})
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div class="mima-bj-grid">
          {rateCard.data && rateCard.data.plans.length > 0 && (
            <div class="mima-bj-field">
              <label for="bj-rate-plan">Rate card suggestion</label>
              <select
                id="bj-rate-plan"
                data-testid="bj-rate-plan"
                value={selectedPlanId}
                onChange={(e) => {
                  const id = (e.currentTarget as HTMLSelectElement).value;
                  setSelectedPlanId(id);
                  const plan = rateCard.data?.plans.find((p) => p.id === id);
                  if (plan && !sparkLabel) setSparkLabel(plan.name.slice(0, BILLING_JOBS_CONFIG.maxLabelLength));
                  setMonthlyDollars('');
                  setDraftJob(null);
                }}
              >
                <option value="">Pick a rate plan…</option>
                {rateCard.data.plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.monthlyRate != null ? `($${p.monthlyRate}/mo)` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div class="mima-bj-field">
            <label for="bj-rate">
              Monthly rate ($) {suggestedCents !== null && <small>· suggested {formatDollars(suggestedCents)}</small>}
            </label>
            <input
              id="bj-rate"
              type="text"
              data-testid="bj-rate-input"
              inputMode="decimal"
              placeholder={suggestedCents !== null ? String(suggestedCents / 100) : '142'}
              value={monthlyDollars}
              onInput={(e) => {
                setMonthlyDollars((e.currentTarget as HTMLInputElement).value);
                setDraftJob(null);
              }}
            />
          </div>

          <div class="mima-bj-field">
            <label for="bj-scholarship">Scholarship %</label>
            <input
              id="bj-scholarship"
              type="number"
              min={0}
              max={100}
              data-testid="bj-scholarship-input"
              value={scholarshipPercent}
              onInput={(e) => {
                setScholarshipPercent((e.currentTarget as HTMLInputElement).value);
                setDraftJob(null);
              }}
            />
          </div>
        </div>

        <div class="mima-bj-grid">
          <label class="mima-bj-check">
            <input
              type="checkbox"
              data-testid="bj-sibling-toggle"
              checked={siblingDiscount}
              onChange={(e) => {
                setSiblingDiscount((e.currentTarget as HTMLInputElement).checked);
                setDraftJob(null);
              }}
            />
            Apply sibling discount ({BILLING_JOBS_CONFIG.siblingDiscountPercent}%)
          </label>

          <div class="mima-bj-field">
            <label for="bj-start-date">Start / effective date</label>
            <input
              id="bj-start-date"
              type="date"
              data-testid="bj-start-date"
              value={startDate}
              onInput={(e) => {
                setStartDate((e.currentTarget as HTMLInputElement).value);
                setDraftJob(null);
              }}
            />
          </div>

          <div class="mima-bj-field">
            <label for="bj-bill-day">Bill day (1–28)</label>
            <input
              id="bj-bill-day"
              type="number"
              min={BILLING_JOBS_CONFIG.minBillDay}
              max={BILLING_JOBS_CONFIG.maxBillDay}
              data-testid="bj-bill-day"
              value={billDay}
              onInput={(e) => {
                setBillDay((e.currentTarget as HTMLInputElement).value);
                setDraftJob(null);
              }}
            />
          </div>
        </div>

        <div class="mima-bj-field">
          <div class="mima-bj-label-row">
            <label for="bj-spark-label">Spark Membership Label (max 20 characters)</label>
            <span
              class={`mima-bj-counter${labelCheck.valid ? '' : ' mima-bj-counter--over'}`}
              data-testid="bj-label-counter"
            >
              {labelCheck.length} / {BILLING_JOBS_CONFIG.maxLabelLength}
            </span>
          </div>
          <input
            id="bj-spark-label"
            type="text"
            data-testid="bj-label-input"
            placeholder="Big Kids 2x"
            value={sparkLabel}
            onInput={(e) => {
              setSparkLabel((e.currentTarget as HTMLInputElement).value);
              setDraftJob(null);
            }}
          />
          {!labelCheck.valid && (
            <div class="mima-bj-warning" role="alert" data-testid="bj-label-overflow-warning">
              Spark labels hold at most {BILLING_JOBS_CONFIG.maxLabelLength} characters. Extra text goes into Membership Notes.{' '}
              <button
                type="button"
                class="mima-bj-btn"
                data-testid="bj-move-overflow-btn"
                onClick={moveOverflowToNotes}
              >
                Move overflow to notes
              </button>
            </div>
          )}
        </div>

        <div class="mima-bj-field">
          <label for="bj-spark-notes">Spark Membership Notes</label>
          <textarea
            id="bj-spark-notes"
            rows={2}
            data-testid="bj-notes-input"
            value={sparkNotes}
            onInput={(e) => {
              setSparkNotes((e.currentTarget as HTMLTextAreaElement).value);
              setDraftJob(null);
            }}
          />
        </div>

        <div class="mima-bj-grid">
          <label class="mima-bj-check">
            <input
              type="checkbox"
              data-testid="bj-card-link-toggle"
              checked={sendCardLink || jobType === 'send_card_link'}
              disabled={jobType === 'send_card_link'}
              onChange={(e) => {
                setSendCardLink((e.currentTarget as HTMLInputElement).checked);
                setDraftJob(null);
              }}
            />
            Send card link to {payerName.trim() || 'payer'} after setup
          </label>

          <label class="mima-bj-check">
            <input
              type="checkbox"
              data-testid="bj-past-due-toggle"
              checked={isPastDue}
              onChange={(e) => {
                setIsPastDue((e.currentTarget as HTMLInputElement).checked);
                setDraftJob(null);
              }}
            />
            Membership is currently past due
          </label>

          {isPastDue && (
            <div class="mima-bj-field">
              <label for="bj-past-due-amount">Past-due amount ($)</label>
              <input
                id="bj-past-due-amount"
                type="text"
                inputMode="decimal"
                data-testid="bj-past-due-input"
                placeholder="142"
                value={pastDueDollars}
                onInput={(e) => {
                  setPastDueDollars((e.currentTarget as HTMLInputElement).value);
                  setDraftJob(null);
                }}
              />
            </div>
          )}
        </div>

        {pastDueWarning && (
          <div class="mima-bj-warning" role="alert" data-testid="bj-past-due-warning">
            {pastDueWarning}
          </div>
        )}

        <div class="mima-bj-review" data-testid="bj-review-summary">
          <span>Review — what Spark Bot will enter:</span>
          <strong>{reviewSummary}</strong>
          {moneyFlag && <small>Money-moving job: requires fresh PIN and typed "{expectedPhrase}".</small>}
        </div>

        {error && (
          <div class="mima-bj-error" role="alert" data-testid="bj-error">
            {error}
          </div>
        )}
        {notice && (
          <div class="mima-bj-success" role="status" data-testid="bj-notice">
            {notice}
          </div>
        )}

        <div class="mima-bj-actions">
          <button
            type="button"
            class="mima-bj-btn"
            data-testid="bj-save-draft-btn"
            disabled={busy || !writable || !labelCheck.valid}
            onClick={() => void saveDraft()}
          >
            Save draft
          </button>
          <button
            type="button"
            class="mima-bj-btn mima-bj-btn--primary"
            data-testid="bj-open-approve-btn"
            disabled={busy || !writable || !labelCheck.valid}
            onClick={() => {
              setError(null);
              setApproveOpen((open) => !open);
            }}
          >
            Approve &amp; send to Spark Bot
          </button>
        </div>

        {approveOpen && (
          <form class="mima-bj-approve-box" data-testid="bj-approve-form" onSubmit={(e) => void handleApproveSubmit(e)}>
            <p>
              Confirm this TEST dry-run job by typing <strong>{expectedPhrase}</strong> and entering your 4-digit personal PIN.
              Nothing charges at creation.
            </p>
            <div class="mima-bj-grid">
              <div class="mima-bj-field">
                <label for="bj-confirm-phrase">Type {expectedPhrase}</label>
                <input
                  id="bj-confirm-phrase"
                  type="text"
                  data-testid="bj-confirm-phrase-input"
                  placeholder={expectedPhrase}
                  value={confirmPhrase}
                  onInput={(e) => setConfirmPhrase((e.currentTarget as HTMLInputElement).value)}
                />
              </div>
              <div class="mima-bj-field">
                <label for="bj-pin">Your 4-digit personal PIN</label>
                <input
                  id="bj-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  autoComplete="off"
                  data-testid="bj-pin-input"
                  value={pin}
                  onInput={(e) => setPin((e.currentTarget as HTMLInputElement).value.replace(/\D/g, '').slice(0, 4))}
                />
              </div>
            </div>
            <div class="mima-bj-actions">
              <button
                type="submit"
                class="mima-bj-btn mima-bj-btn--primary"
                data-testid="bj-confirm-approve-btn"
                disabled={busy}
              >
                Confirm &amp; queue job
              </button>
              <button
                type="button"
                class="mima-bj-btn"
                onClick={() => {
                  setApproveOpen(false);
                  setPin('');
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}

export function SparkJobsList({
  session,
  enabled,
  revision,
  onUnauthorized,
  onRefresh,
}: {
  session: AdminSession;
  enabled: boolean;
  revision: number;
  onUnauthorized: () => void;
  onRefresh: () => void;
}) {
  const list = useBillingJobsList(session, enabled, revision, onUnauthorized);
  const [filter, setFilter] = useState<JobFilter>('all');
  const [activeAction, setActiveAction] = useState<{ jobId: string; kind: 'retry' | 'cancel' | 'approve'; expectedPhrase?: string } | null>(null);
  const [pin, setPin] = useState('');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const jobs = list.data?.jobs ?? [];
  const filtered = useMemo(
    () => (filter === 'all' ? jobs : jobs.filter((j) => j.status === filter)),
    [jobs, filter],
  );

  async function submitJobAction(event: Event) {
    event.preventDefault();
    if (!activeAction) return;
    setError(null);
    if (!/^\d{4}$/.test(pin.trim())) {
      setError('Enter your 4-digit personal PIN.');
      return;
    }
    setBusy(true);
    const submittedPin = pin.trim();
    setPin('');
    try {
      const body: Record<string, unknown> = { pin: submittedPin };
      if (activeAction.kind === 'approve') body.confirmPhrase = confirmPhrase.trim();
      await postBillingJobAction<BillingJobActionResponse>(
        `${encodeURIComponent(activeAction.jobId)}/${activeAction.kind}`,
        body,
        session,
      );
      setActiveAction(null);
      setConfirmPhrase('');
      onRefresh();
    } catch (e) {
      setError(e instanceof BillingJobsActionError ? e.message : 'Job action failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="spark-jobs-heading" data-testid="spark-jobs-list">
      <div class="mima-admin-section-heading">
        <h3 id="spark-jobs-heading">Spark jobs</h3>
        <button type="button" class="mima-bj-btn" onClick={onRefresh}>
          Refresh
        </button>
      </div>
      <div class="mima-bj-filters" role="group" aria-label="Filter Spark jobs">
        {JOB_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            class="mima-bj-pill"
            data-testid={`bj-filter-${f.id}`}
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {list.failed && <AdminReadError label="Spark jobs" status={list.errorStatus} onRetry={onRefresh} />}
      {!list.data && !list.failed && <AdminLoading label="Spark jobs" />}
      {error && (
        <div class="mima-bj-error" role="alert">
          {error}
        </div>
      )}

      {list.data && filtered.length === 0 && (
        <p class="mima-admin-empty" data-testid="spark-jobs-empty">
          No Spark jobs in this view yet.
        </p>
      )}

      {list.data && filtered.length > 0 && (
        <ul class="mima-bj-job-list">
          {filtered.map((job) => {
            const canRetry = (job.status === 'failed' || job.status === 'needs_person') && job.attempts < BILLING_JOBS_CONFIG.maxAttempts;
            const canCancel = job.status !== 'done' && job.status !== 'cancelled';
            const expected = requiredConfirmPhrase(job.payload);
            return (
              <li key={job.id} class="mima-admin-panel mima-bj-job-card" data-testid={`spark-job-${job.id}`}>
                <div class="mima-bj-job-head">
                  <strong>{job.reviewSummary}</strong>
                  <div class="mima-bj-chips">
                    <span class={`mima-bj-status mima-bj-status--${job.status}`} data-testid="spark-job-status">
                      {BILLING_JOBS_CONFIG.statusLabels[job.status]}
                    </span>
                    {job.dryRun && <span class="mima-admin-chip">TEST dry run</span>}
                    {job.money && <span class="mima-admin-chip">Money job</span>}
                  </div>
                </div>
                <small>
                  Label: <code>{job.payload.sparkLabel || '—'}</code> · Attempts: {job.attempts}/{BILLING_JOBS_CONFIG.maxAttempts} · Requested by {job.requestedBy.first}
                  {job.approvedBy ? ` · Approved by ${job.approvedBy.first}` : ''}
                </small>
                {job.result?.sparkMembershipId && (
                  <small>Spark ID: {job.result.sparkMembershipId}{job.result.cardLinkSentAt ? ` · Card link sent ${job.result.cardLinkSentAt}` : ''}</small>
                )}
                {job.result?.notes && <p>{job.result.notes}</p>}
                {job.botLog.length > 0 && (
                  <ol class="mima-bj-log">
                    {job.botLog.map((entry, i) => (
                      <li key={`${job.id}-log-${i}`}>
                        <strong>{entry.actor}</strong>: {entry.note}
                      </li>
                    ))}
                  </ol>
                )}
                <div class="mima-bj-actions">
                  {job.status === 'draft' && (
                    <button
                      type="button"
                      class="mima-bj-btn mima-bj-btn--primary"
                      onClick={() => {
                        setError(null);
                        setConfirmPhrase('');
                        setActiveAction({ jobId: job.id, kind: 'approve', expectedPhrase: expected });
                      }}
                    >
                      Approve &amp; queue
                    </button>
                  )}
                  {canRetry && (
                    <button
                      type="button"
                      class="mima-bj-btn"
                      onClick={() => {
                        setError(null);
                        setActiveAction({ jobId: job.id, kind: 'retry' });
                      }}
                    >
                      Retry
                    </button>
                  )}
                  {canCancel && (
                    <button
                      type="button"
                      class="mima-bj-btn mima-bj-btn--danger"
                      onClick={() => {
                        setError(null);
                        setActiveAction({ jobId: job.id, kind: 'cancel' });
                      }}
                    >
                      Cancel job
                    </button>
                  )}
                </div>

                {activeAction?.jobId === job.id && (
                  <form class="mima-bj-approve-box" onSubmit={(e) => void submitJobAction(e)}>
                    {activeAction.kind === 'approve' && activeAction.expectedPhrase && (
                      <div class="mima-bj-field">
                        <label>
                          Type {activeAction.expectedPhrase}
                          <input
                            type="text"
                            value={confirmPhrase}
                            onInput={(e) => setConfirmPhrase((e.currentTarget as HTMLInputElement).value)}
                          />
                        </label>
                      </div>
                    )}
                    <div class="mima-bj-field">
                      <label>
                        Your 4-digit personal PIN
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={4}
                          autoComplete="off"
                          value={pin}
                          onInput={(e) => setPin((e.currentTarget as HTMLInputElement).value.replace(/\D/g, '').slice(0, 4))}
                        />
                      </label>
                    </div>
                    <div class="mima-bj-actions">
                      <button type="submit" class="mima-bj-btn mima-bj-btn--primary" disabled={busy}>
                        Confirm {activeAction.kind}
                      </button>
                      <button
                        type="button"
                        class="mima-bj-btn"
                        onClick={() => {
                          setActiveAction(null);
                          setPin('');
                        }}
                      >
                        Close
                      </button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
