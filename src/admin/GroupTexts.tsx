import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AdminSession } from './api';
import { AdminLoading, AdminReadError } from './AdminReadState';
import {
  contactOptions,
  previewMessage,
  validateSelection,
  type BookingKind,
  type ContactSelection,
  type MessageWarning,
  type Recipient,
  type Weekday,
} from '../shared/contactList';
import {
  BOOKING_KIND_LABELS,
  LIST_STATE_LABELS,
  WEEKDAY_FULL,
  WEEKDAY_SHORT,
  checkWeekdayDateMatches,
  serializePreviewQuery,
  smsSegmentInfo,
  type GroupTextsClassOption,
  type GroupTextsListChangedPayload,
  type GroupTextsListDetail,
  type GroupTextsRecipientView,
  type GroupTextsStaffMissingPhone,
} from './groupTextsTypes';
import { GroupTextsActionError, submitGroupTextsAction } from './groupTextsApi';
import {
  useGroupTextsListDetail,
  useGroupTextsLists,
  useGroupTextsOptions,
  useGroupTextsPreview,
} from './useGroupTexts';
import './group-texts.css';

const STUDIO_WEEKDAYS: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu'];
const ALL_WEEKDAYS_ORDER: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const ALL_BOOKING_KINDS: readonly BookingKind[] = ['regular', 'trial', 'makeup', 'drop-in'];
const UTC_DAY_TO_WEEKDAY: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

interface GroupDraft {
  key: string;
  mode: 'enrollment' | 'dated';
  weekdays: Weekday[];
  classIds: string[];
  date: string;
  bookingKinds: BookingKind[];
}

function makeGroup(index: number): GroupDraft {
  return {
    key: `g-${index}`,
    mode: 'enrollment',
    weekdays: [],
    classIds: [],
    date: '',
    bookingKinds: [...ALL_BOOKING_KINDS],
  };
}

function weekdayFromIsoDate(iso: string): Weekday | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const stamp = Date.parse(`${iso}T12:00:00Z`);
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== iso) return null;
  return UTC_DAY_TO_WEEKDAY[new Date(stamp).getUTCDay()];
}

function warningText(warning: MessageWarning): string {
  switch (warning.code) {
    case 'past-date': return `Date is in the past: ${warning.value}`;
    case 'invalid-date': return `Not a real calendar date: ${warning.value}`;
    case 'missing-variable': return `Unknown or empty placeholder: {${warning.value}}`;
    case 'missing-link': return `Missing link: ${warning.value}`;
    case 'empty-message': return 'Type a message to see sample texts.';
  }
}

function formatIsoTime(iso: string): string {
  if (!iso) return '';
  return iso.replace('T', ' ').slice(0, 16) + ' UTC';
}

/**
 * v1.14.88 (CALAHR item 10: "picking only Mon 3:10 listed recipients from the 4:00 and 5:05 classes"). Choosing a day (or a date)
 * selects ALL that day's classes; tapping one class then used to UN-tick it, leaving the others. Now, while every class of that day
 * is ticked, the first tap means "only this class"; after that a tap ticks / unticks as usual. Classes on other days are kept.
 */
/**
 * v1.14.104 (CALAHR on TEST 1.14.95, item 17: the "Clean" list took ~20 s with only a grey skeleton): say what is happening and
 * count the seconds, so a slow first read never looks stuck. Usually it is quick now (the tables are read when the screen opens).
 */
export function CleanProgress() {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const t = setInterval(() => setSecs(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div data-testid="gt-clean-progress">
      <p class="mima-admin-gt-muted" role="status" aria-live="polite">
        Checking every student and guardian for this list…{secs >= 2 ? ` ${secs} s` : ''}
        {secs >= 5 ? ' The first check after a while reads the whole contact list and can take up to about 20 seconds.' : ''}
      </p>
      <AdminLoading label="recipient preview" />
    </div>
  );
}

export function pickClass<G extends { classIds: string[] }>(g: G, classId: string, classesByDay: ReadonlyMap<string, readonly { id: string }[]>): G {
  const dayIds = [...classesByDay.values()].map((list) => list.map((c) => c.id)).find((ids) => ids.includes(classId)) ?? [classId];
  const allOfDay = dayIds.length > 1 && dayIds.every((id) => g.classIds.includes(id));
  if (allOfDay) return { ...g, classIds: [...g.classIds.filter((id) => !dayIds.includes(id)), classId] };
  const has = g.classIds.includes(classId);
  return { ...g, classIds: has ? g.classIds.filter((id) => id !== classId) : [...g.classIds, classId] };
}

function DayClassPicker({
  day,
  classes,
  selectedIds,
  onToggleClass,
}: {
  day: Weekday;
  classes: readonly GroupTextsClassOption[];
  selectedIds: readonly string[];
  onToggleClass: (classId: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const paged = contactOptions(classes, search, page);

  return (
    <div class="mima-admin-gt-day-col" data-testid={`gt-day-col-${day}`}>
      <h4>{WEEKDAY_FULL[day]}</h4>
      {classes.length > 1 && classes.every((c) => selectedIds.includes(c.id)) && (
        <p class="mima-admin-gt-muted" data-testid={`gt-day-all-${day}`}>All {WEEKDAY_FULL[day]} classes. Tap one to text only that class.</p>
      )}
      {paged.searchRequired && (
        <input
          type="search"
          aria-label={`Filter ${WEEKDAY_FULL[day]} classes`}
          placeholder="Filter classes"
          value={search}
          onInput={(event) => { setSearch(event.currentTarget.value); setPage(0); }}
        />
      )}
      {!paged.options.length ? (
        <p class="mima-admin-gt-muted">No classes on {WEEKDAY_FULL[day]}.</p>
      ) : (
        <div class="mima-admin-gt-check-list">
          {paged.options.map((cls) => (
            <label key={cls.id} class="mima-admin-gt-check">
              <input
                type="checkbox"
                checked={selectedIds.includes(cls.id)}
                onChange={() => onToggleClass(cls.id)}
              />
              <span>{cls.label}{cls.time ? ` (${cls.time})` : ''}</span>
            </label>
          ))}
        </div>
      )}
      {(page > 0 || paged.hasMore) && (
        <div class="mima-admin-actions">
          {page > 0 && <button type="button" onClick={() => setPage((p) => Math.max(0, p - 1))}>Previous</button>}
          {paged.hasMore && <button type="button" onClick={() => setPage((p) => p + 1)}>More classes</button>}
        </div>
      )}
    </div>
  );
}

function MissingStaffList({ items }: { items: readonly GroupTextsStaffMissingPhone[] }) {
  if (!items.length) return null;
  return (
    <ul class="mima-admin-gt-list" data-testid="gt-staff-missing-phone">
      {items.map((s) => (
        <li key={s.id}>
          <div class="mima-admin-gt-recipient-top">
            <strong>{s.name}</strong>
            <span class="mima-admin-chip">{s.note} (excluded)</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function SavedListWorkflowPanel({
  list,
  session,
  onUpdated,
  onUnauthorized,
}: {
  list: GroupTextsListDetail;
  session: AdminSession;
  onUpdated: (updated: GroupTextsListDetail) => void;
  onUnauthorized: () => void;
}) {
  const [confirmCountText, setConfirmCountText] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [changeNotice, setChangeNotice] = useState<GroupTextsListChangedPayload | null>(null);

  const handleMarkPreviewed = async () => {
    setBusy(true);
    setErrorMsg(null);
    setChangeNotice(null);
    try {
      const res = await submitGroupTextsAction<{ list: GroupTextsListDetail }>('save', {
        listId: list.id,
        selections: list.selections,
        includeStaff: list.includeStaff,
        template: list.message.template,
        referencedDates: list.message.referencedDates,
        title: list.title,
        asDraft: false,
      }, session);
      onUpdated(res.list);
    } catch (err) {
      if (err instanceof GroupTextsActionError && (err.status === 401 || err.status === 403)) {
        onUnauthorized();
        return;
      }
      setErrorMsg('Could not mark list previewed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (event: Event) => {
    event.preventDefault();
    setErrorMsg(null);
    setChangeNotice(null);
    const parsedCount = Number(confirmCountText.trim());
    if (!/^\d+$/.test(confirmCountText.trim()) || !Number.isSafeInteger(parsedCount)) {
      setErrorMsg(`Type the exact text count (${list.counts.totalTexts}).`);
      return;
    }
    if (pin.length < 4 || pin.length > 8) {
      setErrorMsg('Enter your personal PIN (4-8 characters).');
      return;
    }
    const submittedPin = pin;
    setPin('');
    setBusy(true);
    try {
      const res = await submitGroupTextsAction<{ list: GroupTextsListDetail }>('approve', {
        listId: list.id,
        pin: submittedPin,
        confirmCount: parsedCount,
      }, session);
      setConfirmCountText('');
      onUpdated(res.list);
    } catch (err) {
      if (err instanceof GroupTextsActionError) {
        if (err.status === 401) {
          onUnauthorized();
          return;
        }
        if (err.status === 409 && err.code === 'list_changed' && err.payload) {
          const payload = err.payload as unknown as GroupTextsListChangedPayload;
          setChangeNotice(payload);
          setConfirmCountText('');
          if (payload.list) onUpdated(payload.list);
          return;
        }
        if (err.status === 422 && err.code === 'wrong_pin') {
          setErrorMsg('Personal PIN did not match. Try again.');
          return;
        }
        if (err.status === 429 && err.code === 'locked_out') {
          setErrorMsg('Too many wrong PIN attempts. Wait a moment before trying again.');
          return;
        }
        if (err.status === 400 && err.code === 'count_mismatch') {
          const expected = typeof err.payload?.expectedCount === 'number' ? err.payload.expectedCount : list.counts.totalTexts;
          setErrorMsg(`Count did not match. Type ${expected} to confirm.`);
          return;
        }
        if (err.status === 400 && err.code === 'warnings_present') {
          setErrorMsg('Resolve message warnings and ensure at least 1 recipient before approving.');
          return;
        }
        if (err.status === 403) {
          setErrorMsg('Only Gabe or Renee can approve a group text list.');
          return;
        }
      }
      setErrorMsg('Approval failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleDryRun = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await submitGroupTextsAction<{ list: GroupTextsListDetail }>('dry-run', {
        listId: list.id,
      }, session);
      onUpdated(res.list);
    } catch (err) {
      if (err instanceof GroupTextsActionError && (err.status === 401 || err.status === 403)) {
        onUnauthorized();
        return;
      }
      setErrorMsg('Dry run failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="mima-admin-gt-workflow" data-testid="gt-workflow-panel">
      <div class="mima-admin-gt-recipient-top">
        <strong>{list.title}</strong>
        <span class={`mima-admin-chip mima-admin-gt-state-${list.state}`} data-testid="gt-list-state">
          {LIST_STATE_LABELS[list.state]}
        </span>
      </div>
      <p class="mima-admin-gt-muted">
        {list.counts.summary} · Saved {formatIsoTime(list.updatedAt)}
      </p>
      <p class="mima-admin-gt-banner" role="note" data-testid="gt-sending-later-note">
        Sending turns on in a later release.
      </p>

      {changeNotice && (
        <div class="mima-admin-gt-warn" role="alert" data-testid="gt-rebuild-changed">
          <p>{changeNotice.message}. Review the updated list and approve again.</p>
          {changeNotice.added.length > 0 && (
            <div>
              <strong>Added:</strong>
              <ul class="mima-admin-gt-list">
                {changeNotice.added.map((item, idx) => (
                  <li key={`add-${item.maskedPhone}-${idx}`}>
                    <span>{item.guardianName} ({item.maskedPhone})</span>
                    <span>{item.reasons.map((r) => r.label).join(', ')}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {changeNotice.removed.length > 0 && (
            <div>
              <strong>Removed:</strong>
              <ul class="mima-admin-gt-list">
                {changeNotice.removed.map((item, idx) => (
                  <li key={`rem-${item.maskedPhone}-${idx}`}>
                    <span>{item.guardianName} ({item.maskedPhone})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <p class="mima-admin-gt-warn" role="alert" data-testid="gt-action-error">
          {errorMsg}
        </p>
      )}

      {list.state === 'draft' && (
        <div class="mima-admin-actions">
          <button
            type="button"
            disabled={busy}
            data-testid="gt-mark-previewed-btn"
            onClick={handleMarkPreviewed}
          >
            {busy ? 'Updating...' : 'Mark previewed'}
          </button>
        </div>
      )}

      {list.state === 'previewed' && (
        <form class="mima-admin-gt-approve-form" onSubmit={handleApprove} data-testid="gt-approve-form">
          <h4>Approve list (dry run only)</h4>
          <p class="mima-admin-gt-muted">
            Type the exact text count ({list.counts.totalTexts}) and enter your fresh personal PIN. The list is rebuilt right before approval.
          </p>
          {list.warnings.length > 0 && (
            <div data-testid="gt-saved-warnings">
              {list.warnings.map((w) => (
                <p key={`${w.code}:${w.value}`} class="mima-admin-gt-warn">{warningText(w)}</p>
              ))}
            </div>
          )}
          <div class="mima-admin-gt-approve-fields">
            <label>
              Type exact text count ({list.counts.totalTexts})
              <input
                type="text"
                inputMode="numeric"
                aria-label="Confirm exact text count"
                placeholder={String(list.counts.totalTexts)}
                value={confirmCountText}
                onInput={(event) => setConfirmCountText(event.currentTarget.value)}
              />
            </label>
            <label>
              Your personal PIN
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                aria-label="Your personal PIN"
                value={pin}
                onInput={(event) => setPin(event.currentTarget.value)}
              />
            </label>
          </div>
          <div class="mima-admin-actions">
            <button type="submit" disabled={busy} data-testid="gt-approve-btn">
              {busy ? 'Checking...' : 'Approve list'}
            </button>
          </div>
        </form>
      )}

      {list.state === 'approved' && list.approval && (
        <div class="mima-admin-gt-approved-box" data-testid="gt-approved-box">
          <p class="mima-admin-gt-ok">
            Approved by {list.approval.byFirst} for {list.approval.confirmedCount}{' '}
            {list.approval.confirmedCount === 1 ? 'text' : 'texts'} ({formatIsoTime(list.approval.approvedAt)}).
          </p>
          <div class="mima-admin-actions">
            <button
              type="button"
              disabled={busy}
              data-testid="gt-dry-run-btn"
              onClick={handleDryRun}
            >
              {busy ? 'Running dry run...' : 'Dry run'}
            </button>
          </div>
        </div>
      )}

      {list.state === 'dry-run-done' && list.dryRun && (
        <div class="mima-admin-gt-dryrun" data-testid="gt-dry-run-log">
          <h4>Dry run log ({list.dryRun.totalTexts} {list.dryRun.totalTexts === 1 ? 'text' : 'texts'})</h4>
          <p class="mima-admin-gt-muted">
            Simulated by {list.dryRun.byFirst} at {formatIsoTime(list.dryRun.ranAt)}. No texts were sent.
          </p>
          <ul class="mima-admin-gt-list">
            {list.dryRun.entries.map((entry) => (
              <li key={entry.id} data-testid={`gt-dry-run-entry-${entry.id}`}>
                <div class="mima-admin-gt-recipient-top">
                  <strong>{entry.guardianName}</strong>
                  <span class="mima-admin-gt-phone">{entry.maskedPhone}</span>
                  <span class="mima-admin-chip">{entry.steps.join(' → ')}</span>
                </div>
                <p class="mima-admin-gt-sample-body">{entry.renderedText}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function GroupTexts({ session, onUnauthorized }: {
  session: AdminSession;
  onUnauthorized: () => void;
}) {
  const options = useGroupTextsOptions(session, onUnauthorized);
  const approveEnabled = options.approveEnabled;

  const [activeTab, setActiveTab] = useState<'builder' | 'sent-lists'>('builder');
  const [groups, setGroups] = useState<GroupDraft[]>(() => [makeGroup(1)]);
  const nextGroupKey = useRef(2);
  const [includeStaff, setIncludeStaff] = useState(true);
  const [template, setTemplate] = useState('');
  const [listTitle, setListTitle] = useState('');
  const [previewRevision, setPreviewRevision] = useState(0);
  const [listsRevision, setListsRevision] = useState(0);
  const [savedList, setSavedList] = useState<GroupTextsListDetail | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [detailOverride, setDetailOverride] = useState<GroupTextsListDetail | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const listsResource = useGroupTextsLists(approveEnabled && activeTab === 'sent-lists', session, listsRevision, onUnauthorized);
  const detailResource = useGroupTextsListDetail(
    approveEnabled && activeTab === 'sent-lists' ? selectedListId : null,
    session,
    listsRevision,
    onUnauthorized,
  );
  const activeDetail = detailOverride && detailOverride.id === selectedListId
    ? detailOverride
    : detailResource.data?.list ?? null;

  const classes = options.data?.classes ?? [];
  const classesByDay = useMemo(() => {
    const map = new Map<Weekday, GroupTextsClassOption[]>();
    for (const cls of classes) {
      const list = map.get(cls.weekday) ?? [];
      list.push(cls);
      map.set(cls.weekday, list);
    }
    return map;
  }, [classes]);

  // Show Mon–Thu by default, plus Fri/Sat/Sun only when scheduled classes exist (always <= 7 chips).
  const availableWeekdays = useMemo(() => {
    const present = new Set<Weekday>(STUDIO_WEEKDAYS);
    for (const cls of classes) present.add(cls.weekday);
    return ALL_WEEKDAYS_ORDER.filter((day) => present.has(day));
  }, [classes]);

  const { validSelections, validationMessage } = useMemo(() => {
    const built: ContactSelection[] = [];
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const selection: ContactSelection = g.mode === 'dated'
        ? { mode: 'dated', weekdays: g.weekdays, classIds: g.classIds, dates: g.date ? [g.date] : [], bookingKinds: g.bookingKinds }
        : { mode: 'enrollment', weekdays: g.weekdays, classIds: g.classIds, dates: [] };
      try {
        validateSelection(selection);
        built.push(selection);
      } catch (err) {
        const prefix = groups.length > 1 ? `Group ${i + 1}: ` : '';
        return { validSelections: null as ContactSelection[] | null, validationMessage: `${prefix}${(err as Error).message}` };
      }
    }
    return { validSelections: built, validationMessage: null as string | null };
  }, [groups]);

  const effectiveIncludeStaff = options.data?.staffCopyAvailable ? includeStaff : false;
  const previewQuery = useMemo(
    () => (options.data && validSelections ? serializePreviewQuery(validSelections, effectiveIncludeStaff) : null),
    [options.data, validSelections, effectiveIncludeStaff],
  );
  const preview = useGroupTextsPreview(previewQuery, session, previewRevision, onUnauthorized);

  const asOf = preview.data?.asOf ?? options.data?.asOf ?? '2026-11-23';
  const referencedDates = useMemo(
    () => groups.flatMap((g) => g.mode === 'dated' && g.date ? [g.date] : []),
    [groups],
  );
  const segments = useMemo(() => smsSegmentInfo(template), [template]);
  const weekdayChecks = useMemo(
    () => (template.trim() ? checkWeekdayDateMatches(template, asOf, referencedDates) : []),
    [template, asOf, referencedDates],
  );

  // Build up to 3 sample texts client-side using first names only and masked phones.
  const samplePreview = useMemo(() => {
    const source: GroupTextsRecipientView[] = preview.data
      ? (preview.data.recipients.length ? preview.data.recipients : preview.data.staffCopy.recipients).slice(0, 3)
      : [];
    const syntheticRecipients: Recipient[] = source.map((r) => ({
      phone: r.maskedPhone,
      contactIds: [r.id],
      names: [r.guardianFirstName],
      emails: [],
      studentIds: r.studentFirstNames.map((_, idx) => `${r.id}-s-${idx}`),
      studentNames: r.studentFirstNames,
      reasons: [],
      staffCopy: r.staffCopy,
    }));
    const rendered = previewMessage({ template, referencedDates }, syntheticRecipients, asOf);
    return {
      warnings: rendered.warnings,
      samples: source.map((recipient, idx) => ({
        id: recipient.id,
        guardianFirstName: recipient.guardianFirstName,
        maskedPhone: recipient.maskedPhone,
        text: rendered.messages[idx]?.text ?? '',
      })),
    };
  }, [preview.data, template, referencedDates, asOf]);

  if (options.enabled === false) return null;

  const clearSavedPlan = () => {
    setSavedList(null);
    setSaveError(null);
  };

  const updateGroup = (key: string, updater: (group: GroupDraft) => GroupDraft) => {
    clearSavedPlan();
    setGroups((prev) => prev.map((g) => (g.key === key ? updater(g) : g)));
  };

  const toggleDay = (groupKey: string, day: Weekday) => {
    updateGroup(groupKey, (g) => {
      const hasDay = g.weekdays.includes(day);
      const dayClassIds = (classesByDay.get(day) ?? []).map((c) => c.id);
      if (hasDay) {
        const nextDays = g.weekdays.filter((d) => d !== day);
        const dropSet = new Set(dayClassIds);
        return { ...g, weekdays: nextDays, classIds: g.classIds.filter((id) => !dropSet.has(id)) };
      }
      const nextDays = ALL_WEEKDAYS_ORDER.filter((d) => d === day || g.weekdays.includes(d));
      const nextClasses = [...new Set([...g.classIds, ...dayClassIds])];
      return { ...g, weekdays: nextDays, classIds: nextClasses };
    });
  };

  const toggleClass = (groupKey: string, classId: string) => {
    updateGroup(groupKey, (g) => pickClass(g, classId, classesByDay));
  };

  const setGroupMode = (groupKey: string, mode: 'enrollment' | 'dated') => {
    updateGroup(groupKey, (g) => {
      if (g.mode === mode) return g;
      if (mode === 'dated') {
        const dateWeekday = g.date ? weekdayFromIsoDate(g.date) : null;
        if (dateWeekday) {
          const dayClasses = (classesByDay.get(dateWeekday) ?? []).map((c) => c.id);
          return { ...g, mode, weekdays: [dateWeekday], classIds: dayClasses };
        }
        return { ...g, mode };
      }
      return { ...g, mode, date: '' };
    });
  };

  const setGroupDate = (groupKey: string, nextDate: string) => {
    updateGroup(groupKey, (g) => {
      const day = weekdayFromIsoDate(nextDate);
      if (!day) return { ...g, date: nextDate };
      const dayClasses = (classesByDay.get(day) ?? []).map((c) => c.id);
      return { ...g, date: nextDate, weekdays: [day], classIds: dayClasses };
    });
  };

  const toggleBookingKind = (groupKey: string, kind: BookingKind) => {
    updateGroup(groupKey, (g) => {
      const has = g.bookingKinds.includes(kind);
      return { ...g, bookingKinds: has ? g.bookingKinds.filter((k) => k !== kind) : [...g.bookingKinds, kind] };
    });
  };

  const insertPlaceholder = (token: '{guardian}' | '{student}') => {
    clearSavedPlan();
    const el = textareaRef.current;
    if (!el) {
      setTemplate((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${token}`);
      return;
    }
    const start = el.selectionStart ?? template.length;
    const end = el.selectionEnd ?? template.length;
    const next = `${template.slice(0, start)}${token}${template.slice(end)}`;
    setTemplate(next);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const handleSaveList = async (asDraft: boolean) => {
    if (!validSelections) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await submitGroupTextsAction<{ list: GroupTextsListDetail }>('save', {
        selections: validSelections,
        includeStaff: effectiveIncludeStaff,
        template,
        referencedDates,
        ...(listTitle.trim() ? { title: listTitle.trim() } : {}),
        asDraft,
      }, session);
      setSavedList(res.list);
      setListsRevision((v) => v + 1);
    } catch (err) {
      if (err instanceof GroupTextsActionError && (err.status === 401 || err.status === 403)) {
        onUnauthorized();
        return;
      }
      setSaveError('Could not save this list. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const refreshAll = () => {
    options.refresh();
    setPreviewRevision((v) => v + 1);
    setListsRevision((v) => v + 1);
  };

  return (
    <section class="mima-admin-group-texts" aria-labelledby="admin-group-texts-heading" data-testid="group-texts-screen">
      <div class="mima-admin-section-heading">
        <h2 id="admin-group-texts-heading">Group texts (preview)</h2>
        <button type="button" onClick={refreshAll}>Refresh</button>
      </div>

      <p class="mima-admin-gt-banner" role="note" data-testid="gt-preview-only-banner">
        {approveEnabled
          ? 'Dry run only. Sending turns on in a later release.'
          : "Preview only. Sending isn't turned on yet."}
      </p>

      {approveEnabled && (
        <div class="mima-admin-gt-tabs" role="tablist" aria-label="Group texts views">
          <button
            type="button"
            role="tab"
            class="mima-admin-gt-chip-btn"
            aria-selected={activeTab === 'builder'}
            aria-pressed={activeTab === 'builder'}
            data-testid="gt-tab-builder"
            onClick={() => setActiveTab('builder')}
          >
            New list
          </button>
          <button
            type="button"
            role="tab"
            class="mima-admin-gt-chip-btn"
            aria-selected={activeTab === 'sent-lists'}
            aria-pressed={activeTab === 'sent-lists'}
            data-testid="gt-tab-sent-lists"
            onClick={() => { setActiveTab('sent-lists'); setListsRevision((v) => v + 1); }}
          >
            Sent lists
          </button>
        </div>
      )}

      {options.failed && <AdminReadError label="group texts" status={options.errorStatus} onRetry={options.refresh} />}

      {approveEnabled && activeTab === 'sent-lists' ? (
        <section class="mima-admin-panel mima-admin-gt-step" aria-labelledby="gt-sent-lists-heading" data-testid="gt-sent-lists-panel">
          <h3 id="gt-sent-lists-heading">Sent lists</h3>
          <p class="mima-admin-gt-muted">
            Saved group text lists and dry-run logs. Sending turns on in a later release.
          </p>
          {listsResource.failed && (
            <AdminReadError label="saved lists" status={listsResource.errorStatus} onRetry={() => setListsRevision((v) => v + 1)} />
          )}
          {!listsResource.data && !listsResource.failed && <AdminLoading label="saved lists" />}
          {listsResource.data && (
            listsResource.data.lists.length === 0 ? (
              <p class="mima-admin-empty">No saved lists yet. Build a list in the New list tab and save it.</p>
            ) : (
              <ul class="mima-admin-gt-list" data-testid="gt-saved-lists">
                {listsResource.data.lists.map((item) => (
                  <li key={item.id}>
                    <div class="mima-admin-gt-recipient-top">
                      <button
                        type="button"
                        class="mima-admin-link"
                        data-testid={`gt-open-list-${item.id}`}
                        onClick={() => { setSelectedListId(item.id); setDetailOverride(null); }}
                      >
                        <strong>{item.title}</strong>
                      </button>
                      <span class={`mima-admin-chip mima-admin-gt-state-${item.state}`}>
                        {LIST_STATE_LABELS[item.state]}
                      </span>
                    </div>
                    <p class="mima-admin-gt-muted">
                      {item.counts.summary} · {formatIsoTime(item.updatedAt)}
                    </p>
                    {item.messagePreview && <p class="mima-admin-gt-muted">{item.messagePreview}</p>}
                  </li>
                ))}
              </ul>
            )
          )}

          {selectedListId && (
            <div class="mima-admin-gt-detail-box" data-testid="gt-selected-list-detail">
              {detailResource.failed && !activeDetail && (
                <AdminReadError label="saved list" status={detailResource.errorStatus} onRetry={() => setListsRevision((v) => v + 1)} />
              )}
              {!activeDetail && !detailResource.failed && <AdminLoading label="saved list" />}
              {activeDetail && (
                <SavedListWorkflowPanel
                  list={activeDetail}
                  session={session}
                  onUnauthorized={onUnauthorized}
                  onUpdated={(updated) => {
                    setDetailOverride(updated);
                    setListsRevision((v) => v + 1);
                  }}
                />
              )}
            </div>
          )}
        </section>
      ) : !options.data ? !options.failed && <AdminLoading label="group texts" /> : <>
        {/* Step 1: Who */}
        <section class="mima-admin-panel mima-admin-gt-step" aria-labelledby="gt-step-who">
          <div class="mima-admin-gt-step-head">
            <h3 id="gt-step-who">1. Who</h3>
            <button
              type="button"
              data-testid="gt-add-group"
              onClick={() => { clearSavedPlan(); setGroups((prev) => [...prev, makeGroup(nextGroupKey.current++)]); }}
            >
              Add group
            </button>
          </div>
          <p class="mima-admin-gt-muted">
            Add one or more groups. Combine weekly enrolled classes with specific dates (trials, make-ups, or drop-ins).
          </p>

          <div class="mima-admin-gt-groups">
            {groups.map((group, idx) => (
              <div class="mima-admin-gt-group" key={group.key} data-testid={`gt-group-${idx}`}>
                <div class="mima-admin-gt-group-head">
                  <strong>Group {idx + 1}</strong>
                  <div class="mima-admin-gt-chips" role="group" aria-label={`Group ${idx + 1} type`}>
                    <button
                      type="button"
                      class="mima-admin-gt-chip-btn"
                      aria-pressed={group.mode === 'enrollment'}
                      onClick={() => setGroupMode(group.key, 'enrollment')}
                    >
                      Enrolled in
                    </button>
                    <button
                      type="button"
                      class="mima-admin-gt-chip-btn"
                      aria-pressed={group.mode === 'dated'}
                      onClick={() => setGroupMode(group.key, 'dated')}
                    >
                      Coming on a date
                    </button>
                  </div>
                  {groups.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove group ${idx + 1}`}
                      onClick={() => { clearSavedPlan(); setGroups((prev) => prev.filter((item) => item.key !== group.key)); }}
                    >
                      Remove
                    </button>
                  )}
                </div>

                {group.mode === 'dated' && (
                  <div class="mima-admin-gt-dated-row">
                    <label>
                      Date
                      <input
                        type="date"
                        aria-label={`Group ${idx + 1} date`}
                        value={group.date}
                        onInput={(event) => setGroupDate(group.key, event.currentTarget.value)}
                        onChange={(event) => setGroupDate(group.key, event.currentTarget.value)}
                      />
                    </label>
                    <div>
                      <span class="mima-admin-gt-muted">Include:</span>
                      <div class="mima-admin-gt-chips" role="group" aria-label={`Group ${idx + 1} booking kinds`}>
                        {ALL_BOOKING_KINDS.map((kind) => (
                          <button
                            key={kind}
                            type="button"
                            class="mima-admin-gt-chip-btn"
                            aria-pressed={group.bookingKinds.includes(kind)}
                            onClick={() => toggleBookingKind(group.key, kind)}
                          >
                            {BOOKING_KIND_LABELS[kind]}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                <div>
                  <span class="mima-admin-gt-muted">Days:</span>
                  <div class="mima-admin-gt-chips" role="group" aria-label={`Group ${idx + 1} days`}>
                    {availableWeekdays.map((day) => (
                      <button
                        key={day}
                        type="button"
                        class="mima-admin-gt-chip-btn"
                        aria-pressed={group.weekdays.includes(day)}
                        onClick={() => toggleDay(group.key, day)}
                      >
                        {WEEKDAY_SHORT[day]}
                      </button>
                    ))}
                  </div>
                </div>

                {group.weekdays.length > 0 && (
                  <div class="mima-admin-gt-day-grid">
                    {group.weekdays.map((day) => (
                      <DayClassPicker
                        key={day}
                        day={day}
                        classes={classesByDay.get(day) ?? []}
                        selectedIds={group.classIds}
                        onToggleClass={(classId) => toggleClass(group.key, classId)}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div class="mima-admin-gt-staff-row">
            {options.data.staffCopyAvailable ? (
              <div>
                <label class="mima-admin-gt-check">
                  <input
                    type="checkbox"
                    checked={includeStaff}
                    onChange={(event) => { clearSavedPlan(); setIncludeStaff(event.currentTarget.checked); }}
                  />
                  <span>Include staff copy (Gabe, active coaches &amp; staff)</span>
                </label>
                {options.data.staffCopyNote && (
                  <p class="mima-admin-gt-muted" data-testid="gt-staff-note">{options.data.staffCopyNote}</p>
                )}
              </div>
            ) : (
              <p class="mima-admin-gt-muted" data-testid="gt-staff-unavailable">
                {options.data.staffCopyNote || 'Staff copy: not available yet'}
              </p>
            )}
          </div>

          {validationMessage && (
            <p class="mima-admin-gt-muted" role="status" data-testid="gt-validation-note">
              {validationMessage}
            </p>
          )}
        </section>

        {/* Step 2: Clean (automatic) */}
        <section class="mima-admin-panel mima-admin-gt-step" aria-labelledby="gt-step-clean">
          <h3 id="gt-step-clean">2. Clean (automatic)</h3>
          <p class="mima-admin-gt-muted">
            Siblings sharing a guardian phone are combined once. Placeholder students, missing or invalid phones, and opted-out contacts are automatically removed.
          </p>

          {preview.failed && <AdminReadError label="recipient preview" status={preview.errorStatus} onRetry={() => setPreviewRevision((v) => v + 1)} />}
          {previewQuery && !preview.data && !preview.failed && <CleanProgress />}

          {preview.data && (
            <>
              {preview.data.exclusions.length === 0 && preview.data.corrections.length === 0 ? (
                <p class="mima-admin-empty">No exclusions or contact issues found for this selection.</p>
              ) : (
                <>
                  {preview.data.exclusions.length > 0 && (
                    <div>
                      <h4>Removed ({preview.data.exclusions.length})</h4>
                      <ul class="mima-admin-gt-list" data-testid="gt-exclusions-list">
                        {preview.data.exclusions.map((ex, idx) => (
                          <li key={`${ex.code}-${ex.contactId ?? ex.studentId ?? idx}`}>
                            <div class="mima-admin-gt-recipient-top">
                              <strong>{ex.name}</strong>
                              <span class="mima-admin-chip">{ex.reasonLabel}</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {preview.data.corrections.length > 0 && (
                    <div>
                      <h4>Suggested contact fixes (display only)</h4>
                      <ul class="mima-admin-gt-list" data-testid="gt-corrections-list">
                        {preview.data.corrections.map((c) => (
                          <li key={c.contactId}>
                            <strong>{c.name}</strong>
                            <span class="mima-admin-gt-muted">
                              Email found in phone field ({c.suggestedEmail}) — display only; update in Airtable.
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </section>

        {/* Step 3: Message */}
        <section class="mima-admin-panel mima-admin-gt-step" aria-labelledby="gt-step-message">
          <h3 id="gt-step-message">3. Message</h3>
          <div class="mima-admin-gt-chips" role="group" aria-label="Insert placeholder">
            <button type="button" class="mima-admin-gt-chip-btn" onClick={() => insertPlaceholder('{guardian}')}>
              + {'{guardian}'}
            </button>
            <button type="button" class="mima-admin-gt-chip-btn" onClick={() => insertPlaceholder('{student}')}>
              + {'{student}'}
            </button>
          </div>
          <label>
            Message text
            <textarea
              ref={textareaRef}
              class="mima-admin-gt-textarea"
              aria-label="Message text"
              placeholder="Aloha {guardian}! Reminder for {student}: classes are ON Wednesday, Nov 25 and OFF Thursday, Nov 26."
              value={template}
              onInput={(event) => { clearSavedPlan(); setTemplate(event.currentTarget.value); }}
            />
          </label>
          <div class="mima-admin-gt-meta" data-testid="gt-sms-counter">
            <span>
              {segments.chars} {segments.chars === 1 ? 'character' : 'characters'} · {segments.segments}{' '}
              {segments.segments === 1 ? 'SMS segment' : 'SMS segments'} ({segments.encoding})
            </span>
            <span>Placeholders use first names only in samples.</span>
          </div>

          {weekdayChecks.length > 0 && (
            <ul class="mima-admin-gt-check-pills" aria-label="Date checks" data-testid="gt-weekday-checks">
              {weekdayChecks.map((check) => (
                <li key={`${check.matchedText}-${check.isoDate}`}>
                  {check.matches ? (
                    <span class="mima-admin-chip mima-admin-gt-ok">{check.matchedText} ✓</span>
                  ) : (
                    <span class="mima-admin-gt-warn">
                      Weekday mismatch: {check.matchedText} is a {check.actualDay}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {template.trim() && samplePreview.warnings.length > 0 && (
            <div data-testid="gt-message-warnings">
              {samplePreview.warnings.map((w) => (
                <p key={`${w.code}:${w.value}`} class="mima-admin-gt-warn">{warningText(w)}</p>
              ))}
            </div>
          )}
        </section>

        {/* Step 4: Preview (+ Save / Approve / Dry run when MIMA_GROUP_TEXTS_APPROVE is on) */}
        <section class="mima-admin-panel mima-admin-gt-step" aria-labelledby="gt-step-preview">
          <h3 id="gt-step-preview">{approveEnabled ? '4. Preview, approve & dry run' : '4. Preview'}</h3>
          <p class="mima-admin-gt-banner">
            {approveEnabled
              ? 'Dry run only. Sending turns on in a later release.'
              : "Preview only. Sending isn't turned on yet."}
          </p>

          {!previewQuery ? (
            <p class="mima-admin-empty">Select at least one group above to build a recipient preview.</p>
          ) : !preview.data ? (
            !preview.failed && <AdminLoading label="recipient preview" />
          ) : (
            <>
              <p class="mima-admin-gt-count-line" role="status" data-testid="gt-count-line">
                {preview.data.counts.summary}
              </p>

              {template.trim() && samplePreview.samples.length > 0 && (
                <div>
                  <h4>Sample texts ({samplePreview.samples.length})</h4>
                  <div class="mima-admin-gt-samples" data-testid="gt-samples">
                    {samplePreview.samples.map((sample) => (
                      <article class="mima-admin-gt-sample" key={sample.id}>
                        <div class="mima-admin-gt-sample-head">
                          <strong>{sample.guardianFirstName}</strong>
                          <span class="mima-admin-gt-phone">{sample.maskedPhone}</span>
                        </div>
                        <p class="mima-admin-gt-sample-body">{sample.text}</p>
                      </article>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h4>Family recipients ({preview.data.recipients.length})</h4>
                {!preview.data.recipients.length ? (
                  <p class="mima-admin-empty">No family recipients match this selection.</p>
                ) : (
                  <ul class="mima-admin-gt-list" data-testid="gt-recipients-list">
                    {preview.data.recipients.map((r) => (
                      <li key={r.id}>
                        <div class="mima-admin-gt-recipient-top">
                          <strong>{r.guardianName}</strong>
                          <span class="mima-admin-gt-phone">{r.maskedPhone}</span>
                        </div>
                        {r.studentFirstNames.length > 0 && (
                          <p class="mima-admin-gt-muted">
                            {r.studentFirstNames.length === 1 ? 'Student' : 'Students'}: {r.studentFirstNames.join(', ')}
                          </p>
                        )}
                        <div class="mima-admin-gt-chips">
                          {r.reasons.map((reason, idx) => (
                            <span key={`${r.id}-why-${idx}`} class="mima-admin-chip">{reason.label}</span>
                          ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h4>Staff copy</h4>
                {!preview.data.staffCopy.available ? (
                  <p class="mima-admin-gt-muted">{preview.data.staffCopy.note || 'Staff copy: not available yet'}</p>
                ) : !preview.data.staffCopy.included ? (
                  <p class="mima-admin-gt-muted">Staff copy is turned off for this preview.</p>
                ) : (
                  <>
                    {preview.data.staffCopy.note && (
                      <p class="mima-admin-gt-muted">{preview.data.staffCopy.note}</p>
                    )}
                    {!preview.data.staffCopy.recipients.length ? (
                      <p class="mima-admin-gt-muted">No active staff with a valid phone number.</p>
                    ) : (
                      <ul class="mima-admin-gt-list" data-testid="gt-staff-list">
                        {preview.data.staffCopy.recipients.map((s) => (
                          <li key={s.id}>
                            <div class="mima-admin-gt-recipient-top">
                              <strong>{s.guardianName}</strong>
                              <span class="mima-admin-gt-phone">{s.maskedPhone}</span>
                            </div>
                            {s.alsoFamily && <span class="mima-admin-chip">Also a family recipient (1 text)</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                    {preview.data.staffCopy.missingPhone && preview.data.staffCopy.missingPhone.length > 0 && (
                      <div>
                        <h5>Staff without phone on file (excluded)</h5>
                        <MissingStaffList items={preview.data.staffCopy.missingPhone} />
                      </div>
                    )}
                  </>
                )}
              </div>

              {preview.data.exclusions.length > 0 && (
                <div>
                  <h4>Removed from list ({preview.data.exclusions.length})</h4>
                  <ul class="mima-admin-gt-list" data-testid="gt-preview-removed-list">
                    {preview.data.exclusions.map((ex, idx) => (
                      <li key={`rm-${ex.code}-${ex.contactId ?? ex.studentId ?? idx}`}>
                        <div class="mima-admin-gt-recipient-top">
                          <span>{ex.name}</span>
                          <span class="mima-admin-chip">{ex.reasonLabel}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {approveEnabled && (
                <div class="mima-admin-gt-save-area" data-testid="gt-save-area">
                  <h4>Save &amp; approve (dry run)</h4>
                  <label class="mima-admin-gt-title-label">
                    List name (optional)
                    <input
                      type="text"
                      maxLength={120}
                      aria-label="List name"
                      placeholder="e.g. Thanksgiving schedule reminder"
                      value={listTitle}
                      onInput={(event) => { clearSavedPlan(); setListTitle(event.currentTarget.value); }}
                    />
                  </label>
                  <div class="mima-admin-actions">
                    <button
                      type="button"
                      disabled={saving || !validSelections}
                      data-testid="gt-save-list-btn"
                      onClick={() => handleSaveList(false)}
                    >
                      {saving ? 'Saving...' : 'Save list'}
                    </button>
                    <button
                      type="button"
                      disabled={saving || !validSelections}
                      data-testid="gt-save-draft-btn"
                      onClick={() => handleSaveList(true)}
                    >
                      Save draft
                    </button>
                  </div>
                  {saveError && <p class="mima-admin-gt-warn" role="alert">{saveError}</p>}

                  {savedList && (
                    <SavedListWorkflowPanel
                      list={savedList}
                      session={session}
                      onUnauthorized={onUnauthorized}
                      onUpdated={(updated) => {
                        setSavedList(updated);
                        setListsRevision((v) => v + 1);
                      }}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </>}
    </section>
  );
}
