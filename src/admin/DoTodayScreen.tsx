import { useEffect, useMemo, useState } from 'preact/hooks';
import { useOfficeFromSession } from './officeAutoUnlock';
import { clearOfficeLock, useOfficeSession } from './officeSession';
import { api, ApiError, NetworkError, type OfficeToday } from '../api';
import { lockoutMessage } from '../api/lockout';
import { addDays, formatFull, formatMonthDay, formatMonthDayYear } from '../domain/dates';
import {
  DO_TODAY_DATE_CHIPS,
  DO_TODAY_EVENT_BADGE,
  DO_TODAY_SORT_OPTIONS,
  rankDoTodayList,
  type DoTodayAudience,
  type DoTodayExtras,
  type DoTodayRankedCard,
  type DoTodaySort,
  type DoTodayTab,
} from '../domain/doToday';
import {
  DO_TODAY_RELMILOCE_SORT_OPTIONS,
  rankDoTodayRelevanceList,
  type DoTodayRelevanceCard,
  type DoTodayRelevanceSort,
} from '../domain/doTodayRelevance';
import { useDoTodayRelevanceEnabled } from './useDoTodayRelevance';
import { ageChipText, displayLeadName } from '../domain/names';
import { STAGE_LABEL, relDayLong } from '../domain/pipeline';
import { quoMessageUrl } from '../lib/quo';
import { adminToken, officeAdminSession } from '../state/adminSession';
import {
  completeItem,
  guardianOf,
  loadGuardians,
  officeData,
  officeError,
  officeGuardians,
  officeLoading,
  officeStatus,
  officeMarks,
  refreshOffice,
  snoozeItem,
} from '../state/office';
import { showToast } from '../state/store';
import { PinPad } from '../ui/PinPad';
import { QUO_INBOX_URL } from './adminSidebarModel';
import type { AdminSession } from './api';
import { plural } from './plural';
import type { AdminStudentName } from './types';
import './do-today.css';

const SORT_STORAGE_KEY = 'mima.dotoday.sort';
const RELMILOCE_SORT_STORAGE_KEY = 'mima.dotoday.relevanceSort';

function isValidSort(value: unknown): value is DoTodaySort {
  return value === 'relevance' || value === 'due-asc' || value === 'due-desc';
}

function isValidRelevanceSort(value: unknown): value is DoTodayRelevanceSort {
  return value === 'relevance' || value === 'due-date';
}

/** v1.14.47 (CALAHR round 2, item 6): Old & stale tasks overdue by more than this fold under "Very old". */
export const VERY_OLD_DAYS = 365;
export function loadDoTodaySort(): DoTodaySort {
  try {
    const raw = globalThis.localStorage?.getItem(SORT_STORAGE_KEY);
    return isValidSort(raw) ? raw : 'relevance';
  } catch {
    return 'relevance';
  }
}

export function saveDoTodaySort(sort: DoTodaySort): void {
  try {
    globalThis.localStorage?.setItem(SORT_STORAGE_KEY, sort);
  } catch {
    /* private mode: memory only */
  }
}

export function loadDoTodayRelevanceSort(): DoTodayRelevanceSort {
  try {
    const raw = globalThis.localStorage?.getItem(RELMILOCE_SORT_STORAGE_KEY);
    return isValidRelevanceSort(raw) ? raw : 'relevance';
  } catch {
    return 'relevance';
  }
}

export function saveDoTodayRelevanceSort(sort: DoTodayRelevanceSort): void {
  try {
    globalThis.localStorage?.setItem(RELMILOCE_SORT_STORAGE_KEY, sort);
  } catch {
    /* private mode: memory only */
  }
}

export interface DoTodayScreenProps {
  audience: DoTodayAudience;
  session: AdminSession;
  onSelectStudent?: (student: AdminStudentName) => void;
  /** Optional read-only data override (primarily for tests); defaults to shared Office follow-up data. */
  initialData?: OfficeToday | null;
  /** Optional additional ranking signals/events (e.g. from Conversations or test fixtures). */
  extras?: DoTodayExtras;
  /** Optional MIMA_DO_TODAY_RELMILOCE flag override (tests); defaults to /admin-api/do-today/relevance-status when live. */
  relevanceEnabled?: boolean;
}

export function DoTodayScreen({
  audience,
  session,
  onSelectStudent,
  initialData,
  extras,
  relevanceEnabled: relevanceEnabledProp,
}: DoTodayScreenProps) {
  const isProspects = audience === 'prospects';
  const title = isProspects ? 'Prospects do today' : 'Members do today';
  const data = initialData !== undefined ? initialData : officeData.value;
  const loading = initialData === undefined && officeLoading.value;
  const error = initialData === undefined ? officeError.value : null;
  const hasAdmin = !!adminToken();
  const shouldFetchRelevance = relevanceEnabledProp === undefined && initialData === undefined;
  const relevanceStatus = useDoTodayRelevanceEnabled(session, () => {}, shouldFetchRelevance);
  const relevanceEnabled = relevanceEnabledProp ?? (relevanceStatus.data?.enabled === true);
  // v1.14.44 (CALAHR 23 Nov C): a signed-in Gabe / Renee opens follow-ups with no second PIN
  // Gemini review of v1.14.44 (1.2): the same renewal + 10-minute lock as Office & settings; a locked Office needs the PIN.
  const officeSession = useOfficeSession();
  const auto = useOfficeFromSession(initialData === undefined ? session.personalToken : null, { onUnlocked: refreshOffice });

  const [tab, setTab] = useState<DoTodayTab>('due');
  const [sort, setSort] = useState<DoTodaySort>(() => loadDoTodaySort());
  const [relevanceSort, setRelevanceSort] = useState<DoTodayRelevanceSort>(() => loadDoTodayRelevanceSort());
  const [historyStudentId, setHistoryStudentId] = useState<string | null>(null);
  const [replyEdits, setReplyEdits] = useState<Record<string, string>>({});
  const [nextStepOpenId, setNextStepOpenId] = useState<string | null>(null);
  const [previewDates, setPreviewDates] = useState<Record<string, string>>({});
  const [customDateOpenId, setCustomDateOpenId] = useState<string | null>(null);
  const [hiddenInSession, setHiddenInSession] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // v1.14.47 (CALAHR round 2, item 6): Old & stale tasks more than about a year overdue (2020, 2021 ...) fold under "Very old".
  const [showVeryOld, setShowVeryOld] = useState(false);

  // Auto-load existing read-only Office follow-up data when unlocked and not yet loaded.
  useEffect(() => {
    if (initialData !== undefined) return;
    if (!officeData.value && hasAdmin && !officeLoading.value && !officeError.value) {
      void refreshOffice();
    }
  }, [initialData, hasAdmin]);

  // Reset open history drawer when switching between Prospects and Members screens.
  useEffect(() => {
    setHistoryStudentId(null);
    setNextStepOpenId(null);
    setCustomDateOpenId(null);
    setTab('due');
  }, [audience]);

  // Close the Conversation History panel on Escape before AdminGate's Escape handler closes Admin.
  useEffect(() => {
    if (!historyStudentId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setHistoryStudentId(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [historyStudentId]);

  // Read-only guardian lookup when opening a student's conversation history.
  useEffect(() => {
    if (!historyStudentId || initialData !== undefined || !hasAdmin) return;
    void loadGuardians(historyStudentId);
  }, [historyStudentId, initialData, hasAdmin]);

  const changeSort = (next: DoTodaySort) => {
    setSort(next);
    saveDoTodaySort(next);
  };

  const changeRelevanceSort = (next: DoTodayRelevanceSort) => {
    setRelevanceSort(next);
    saveDoTodayRelevanceSort(next);
  };

  // Subscribe to officeGuardians & officeMarks signals so guardian names & local marks update reactively.
  const guardiansMap = officeGuardians.value;
  const marksMap = officeMarks.value;

  const guardianNameByStudent = useMemo(() => {
    const out: Record<string, string | null> = {};
    for (const [id, entry] of Object.entries(guardiansMap)) {
      if (Array.isArray(entry) && entry[0]) out[id] = entry[0].name;
    }
    if (extras?.guardianNameByStudent) {
      for (const [id, name] of Object.entries(extras.guardianNameByStudent)) {
        out[id] = name;
      }
    }
    return out;
  }, [guardiansMap, extras?.guardianNameByStudent]);

  const mergedExtras = useMemo<DoTodayExtras>(
    () => ({
      ...extras,
      notes: extras?.notes ?? data?.notes ?? [],
      marksByStudent: extras?.marksByStudent ?? marksMap,
      guardianNameByStudent,
    }),
    [extras, data?.notes, marksMap, guardianNameByStudent],
  );

  const partitions = useMemo(() => {
    if (!data) return { dueNow: [], comingUp: [], stale: [], all: [] };
    if (relevanceEnabled) {
      return rankDoTodayRelevanceList(data.items, audience, data.today, { sort: relevanceSort, extras: mergedExtras });
    }
    return rankDoTodayList(data.items, audience, data.today, { sort, extras: mergedExtras });
  }, [data, audience, relevanceEnabled, relevanceSort, sort, mergedExtras]);

  const rawVisible = tab === 'due' ? partitions.dueNow : tab === 'coming-up' ? partitions.comingUp : partitions.stale;
  const shownCards = rawVisible.filter((card) => !hiddenInSession[card.item.id]);
  const hiddenCount = rawVisible.length - shownCards.length;
  const isVeryOld = (card: { daysOverdue: number }) => tab === 'stale' && card.daysOverdue > VERY_OLD_DAYS;
  const veryOldCount = shownCards.filter(isVeryOld).length;
  const visibleCards = showVeryOld ? shownCards : shownCards.filter((card) => !isVeryOld(card));

  const historyCard = useMemo(
    () => (historyStudentId ? partitions.all.find((c) => c.item.id === historyStudentId) ?? null : null),
    [historyStudentId, partitions.all],
  );

  const copyText = (key: string, text: string, message: string) => {
    setCopiedId(key);
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(
        () => showToast(message),
        () => showToast('Select and copy the text manually.', 'warn'),
      );
    } else {
      showToast(message);
    }
  };

  // If Office follow-up data has not been unlocked yet in this Admin session, let Gabe/Renee unlock read-only access.
  if (!data && !loading && !hasAdmin && auto === 'trying') {
    return <section class="mima-dotoday" data-testid={`dotoday-screen-${audience}`}><p role="status" class="pin-status"><span class="pin-spinner" aria-hidden="true" /> Opening follow-ups…</p></section>;
  }
  // Gemini 1.2: once Office locked itself (10 minutes without use) the follow-ups stay hidden until the PIN is typed again.
  const officeLockedOut = initialData === undefined && !hasAdmin && !!officeSession.lockedNote;
  if ((!data && !loading && !hasAdmin) || officeLockedOut) {
    return (
      <section class="mima-dotoday" data-testid={`dotoday-screen-${audience}`} aria-labelledby="dotoday-heading">
        <div class="mima-dotoday-head">
          <div>
            <h2 id="dotoday-heading">{title}</h2>
            <p class="mima-dotoday-subtitle">
              {isProspects
                ? 'Relevance-ranked prospect follow-ups with suggested replies and conversation history.'
                : 'Relevance-ranked member follow-ups with suggested replies and conversation history.'}
            </p>
          </div>
        </div>
        <div class="mima-admin-panel mima-admin-office-unlock" data-testid="dotoday-unlock">
          <h3>Unlock Admin follow-up data</h3>
          {officeLockedOut && <p class="mima-admin-office-locked" role="alert" data-testid="dotoday-office-locked">{officeSession.lockedNote}</p>}
          <p>Read-only preview. Gabe or Renee: enter your PIN to load follow-ups from Admin.</p>
          <PinPad
            alpha
            title="Your PIN for Admin"
            maxLength={8}
            onSubmit={async (pin) => {
              try {
                const s = await api.auth(pin, 'admin', { personal: session.personalToken ?? null });
                if (s.role !== 'admin') return { ok: false, message: 'Admin is limited to Gabe and Renee.' };
                officeAdminSession.value = s;
                clearOfficeLock();
                await refreshOffice();
                return { ok: true };
              } catch (e) {
                if (e instanceof NetworkError) return { ok: false, message: 'No wifi: loading follow-ups needs the internet.' };
                if (e instanceof ApiError && e.status === 429) return { ok: false, message: lockoutMessage(e) };
                if (e instanceof ApiError && (e.code === 'admin_limited' || e.code === 'must_change')) return { ok: false, message: e.message };
                return { ok: false, message: "That PIN isn't right." };
              }
            }}
          />
        </div>
      </section>
    );
  }

  const today = data?.today ?? '';
  const tabDefs: readonly { id: DoTodayTab; label: string; count: number }[] = [
    { id: 'due', label: 'Due now', count: partitions.dueNow.length },
    { id: 'coming-up', label: 'Coming up', count: partitions.comingUp.length },
    { id: 'stale', label: 'Old & stale', count: partitions.stale.length },
  ];

  return (
    <section
      class="mima-dotoday"
      data-testid={`dotoday-screen-${audience}`}
      data-audience={audience}
      data-sort={relevanceEnabled ? relevanceSort : sort}
      data-relevance-v1={relevanceEnabled ? 'true' : 'false'}
      aria-labelledby="dotoday-heading"
    >
      <div class="mima-dotoday-head">
        <div>
          <h2 id="dotoday-heading">{title}</h2>
          <p class="mima-dotoday-subtitle">
            {today ? formatFull(today) : 'Loading…'} ·{' '}
            {partitions.dueNow.length} {plural(partitions.dueNow.length, 'task')} due now
            {isProspects ? ' · former prospects hidden' : ''}
          </p>
        </div>
        <div class="mima-dotoday-head-actions">
          {initialData === undefined && (
            <button
              type="button"
              class="mima-dotoday-btn"
              disabled={loading}
              onClick={() => void refreshOffice()}
            >
              {loading ? 'Loading…' : 'Refresh'}
            </button>
          )}
        </div>
      </div>

      <div class="mima-dotoday-banner" role="note">
        {/* v1.14.57 (CALAHR on TEST v1.14.56): Done and Snooze save, so the banner says what they do instead of "read-only". */}
        {officeStatus.value?.writes
          ? <><strong>Done and Snooze save to Airtable</strong> (with Undo under Admin settings › Today). Nothing is texted from this screen.</>
          : <><strong>Done and Snooze are kept on this iPad</strong> (Admin writes are off). Nothing is texted or written to Airtable from this screen.</>}
      </div>

      {error && (
        <div class="mima-admin-panel" role="alert">
          <p>{error}</p>
          {initialData === undefined && (
            <button type="button" class="mima-dotoday-btn" onClick={() => void refreshOffice()}>
              Try again
            </button>
          )}
        </div>
      )}

      {!data && loading && (
        <div class="mima-admin-panel" role="status">
          Loading {title.toLowerCase()}…
        </div>
      )}

      {data && (
        <>
          <div class="mima-dotoday-controls">
            <div class="mima-dotoday-tabs" role="tablist" aria-label={`${title} views`}>
              {tabDefs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  class="mima-dotoday-tab"
                  data-testid={`dotoday-tab-${t.id}`}
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                >
                  <span>{t.label}</span>
                  <span class="mima-dotoday-tab-count">{t.count}</span>
                </button>
              ))}
            </div>

            <div class="mima-dotoday-sort" role="group" aria-label="Sort follow-ups">
              <span class="mima-dotoday-sort-label">Sort:</span>
              {relevanceEnabled
                ? DO_TODAY_RELMILOCE_SORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      class="mima-dotoday-sort-btn"
                      data-testid={`dotoday-sort-${opt.id}`}
                      aria-pressed={relevanceSort === opt.id}
                      onClick={() => changeRelevanceSort(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))
                : DO_TODAY_SORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      class="mima-dotoday-sort-btn"
                      data-testid={`dotoday-sort-${opt.id}`}
                      aria-pressed={sort === opt.id}
                      onClick={() => changeSort(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
            </div>
          </div>

          {hiddenCount > 0 && (
            <div class="mima-dotoday-dismissed-bar" role="status">
              <span>
                {hiddenCount} {plural(hiddenCount, 'task')} hidden for this session (closed, snoozed or dismissed).
              </span>
              <button
                type="button"
                class="mima-dotoday-btn mima-dotoday-btn--subtle"
                onClick={() => setHiddenInSession({})}
              >
                Show all
              </button>
            </div>
          )}

          <div class={`mima-dotoday-layout${historyCard ? ' mima-dotoday-layout--split' : ''}`}>
            <div class="mima-dotoday-list-pane" data-testid="dotoday-list-pane">
              {visibleCards.length === 0 && veryOldCount > 0 && !showVeryOld ? null : visibleCards.length === 0 ? (
                <p class="mima-admin-empty" data-testid="dotoday-empty">
                  {tab === 'due'
                    ? `No ${audience} follow-ups due right now.`
                    : tab === 'coming-up'
                      ? `No upcoming ${audience} tasks scheduled.`
                      : `No old or stale ${audience} tasks.`}
                </p>
              ) : (
                visibleCards.map((card) => (
                  <DoTodayCardView
                    key={card.item.id}
                    card={card}
                    today={today}
                    selected={historyCard?.item.id === card.item.id}
                    replyValue={replyEdits[card.item.id] ?? card.suggestedReply}
                    onReplyChange={(val) => setReplyEdits((prev) => ({ ...prev, [card.item.id]: val }))}
                    nextStepOpen={nextStepOpenId === card.item.id}
                    onToggleNextStep={() =>
                      setNextStepOpenId((cur) => (cur === card.item.id ? null : card.item.id))
                    }
                    previewDate={previewDates[card.item.id] ?? card.suggestedNextStep.suggestedDate}
                    onPreviewDate={(date) => setPreviewDates((prev) => ({ ...prev, [card.item.id]: date }))}
                    customDateOpen={customDateOpenId === card.item.id}
                    onToggleCustomDate={(open) => setCustomDateOpenId(open ? card.item.id : null)}
                    copiedId={copiedId}
                    onCopyReply={(text) =>
                      copyText(`reply:${card.item.id}`, text, 'Suggested reply copied. Nothing was sent.')
                    }
                    onCopyNextStep={(text) =>
                      copyText(`next:${card.item.id}`, text, 'Next step copied (read-only preview).')
                    }
                    onOpenHistory={() => setHistoryStudentId(card.item.id)}
                    onHideSession={() => setHiddenInSession((prev) => ({ ...prev, [card.item.id]: true }))}
                    onDone={() => {
                      completeItem(card.item);
                      setHiddenInSession((prev) => ({ ...prev, [card.item.id]: true }));
                      showToast(`Done: ${displayLeadName(card.item.name, card.guardianName)} is closed.${officeStatus.value?.writes ? '' : ' Saved on this iPad (Airtable writes are off).'}`);
                    }}
                    onSnooze={(until) => {
                      snoozeItem(card.item, until);
                      setHiddenInSession((prev) => ({ ...prev, [card.item.id]: true }));
                      showToast(`Snoozed until ${formatMonthDay(until)}.${officeStatus.value?.writes ? '' : ' Saved on this iPad (Airtable writes are off).'}`);
                    }}
                    onSelectStudent={onSelectStudent}
                  />
                ))
              )}
              {veryOldCount > 0 && (
                <button
                  type="button"
                  class="mima-dotoday-btn mima-dotoday-btn--subtle mima-dotoday-veryold"
                  data-testid="dotoday-very-old-toggle"
                  aria-expanded={showVeryOld}
                  onClick={() => setShowVeryOld((v) => !v)}
                >
                  {showVeryOld ? `Hide very old (${veryOldCount})` : `Very old: ${veryOldCount} more than a year overdue (show)`}
                </button>
              )}
            </div>

            {historyCard && (
              <ConversationHistoryPane
                card={historyCard}
                today={today}
                guardian={initialData === undefined ? guardianOf(historyCard.item.id) : null}
                onClose={() => setHistoryStudentId(null)}
                onSelectStudent={onSelectStudent}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
}

interface DoTodayCardViewProps {
  card: DoTodayRankedCard | DoTodayRelevanceCard;
  today: string;
  selected: boolean;
  replyValue: string;
  onReplyChange: (value: string) => void;
  nextStepOpen: boolean;
  onToggleNextStep: () => void;
  previewDate: string;
  onPreviewDate: (date: string) => void;
  customDateOpen: boolean;
  onToggleCustomDate: (open: boolean) => void;
  copiedId: string | null;
  onCopyReply: (text: string) => void;
  onCopyNextStep: (text: string) => void;
  onOpenHistory: () => void;
  onHideSession: () => void;
  onDone: () => void;
  onSnooze: (until: string) => void;
  onSelectStudent?: (student: AdminStudentName) => void;
}

function DoTodayCardView({
  card,
  today,
  selected,
  replyValue,
  onReplyChange,
  nextStepOpen,
  onToggleNextStep,
  previewDate,
  onPreviewDate,
  customDateOpen,
  onToggleCustomDate,
  copiedId,
  onCopyReply,
  onCopyNextStep,
  onOpenHistory,
  onHideSession,
  onDone,
  onSnooze,
  onSelectStudent,
}: DoTodayCardViewProps) {
  const { item } = card;
  const [confirmDone, setConfirmDone] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const dueText = !card.dueDate
    ? 'No due date'
    : card.bucket === 'overdue'
      ? `Was due ${relDayLong(card.dueDate, today)}${card.dueDate.slice(0, 4) !== today.slice(0, 4) ? ` (${formatMonthDayYear(card.dueDate, today)})` : ''}`
      : card.bucket === 'today'
        ? 'Due today'
        : `Due ${relDayLong(card.dueDate, today)} (${formatMonthDayYear(card.dueDate, today)})`;

  const cardClasses = [
    'mima-dotoday-card',
    card.bucket === 'overdue' ? 'mima-dotoday-card--overdue' : '',
    card.bucket === 'today' ? 'mima-dotoday-card--today' : '',
    card.faded ? 'mima-dotoday-card--faded' : '',
    card.isStale ? 'mima-dotoday-card--stale' : '',
    selected ? 'mima-dotoday-card--selected' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <article
      class={cardClasses}
      data-testid="dotoday-card"
      data-student-id={item.id}
      data-score={String(card.score)}
      data-due={card.dueDate ?? ''}
      data-age-band={card.ageBand}
      data-faded={card.faded ? 'true' : 'false'}
      data-stale={card.isStale ? 'true' : 'false'}
    >
      <header class="mima-dotoday-card-head">
        <div class="mima-dotoday-identity">
          {onSelectStudent ? (
            <button
              type="button"
              class="mima-dotoday-name-btn"
              onClick={() => onSelectStudent({ id: item.id, name: item.name })}
            >
              {displayLeadName(item.name, card.guardianName)}
            </button>
          ) : (
            <h3 class="mima-dotoday-name">{displayLeadName(item.name, card.guardianName)}</h3>
          )}
          {ageChipText(item.age) && <span class="mima-admin-chip" data-testid="dotoday-age">{ageChipText(item.age)}</span>}
          {card.audience === 'prospects' && (
            <span class="mima-admin-chip">{STAGE_LABEL[card.stage]}</span>
          )}
          {card.audience === 'members' && (
            <span class="mima-admin-chip" data-testid="dotoday-member-chip">Member</span>
          )}
          {card.audience === 'members' && item.classes.length > 0 && (
            <span class="mima-admin-chip">{item.classes[0]}</span>
          )}
          {card.isCardLinkTask && <span class="mima-admin-chip">Card link</span>}
        </div>
        <div class="mima-dotoday-due-wrap">
          <span
            class={`mima-dotoday-due-chip${
              card.bucket === 'overdue'
                ? ' mima-dotoday-due-chip--overdue'
                : card.bucket === 'today'
                  ? ' mima-dotoday-due-chip--today'
                  : ''
            }`}
          >
            {dueText}
          </span>
          <span class="mima-dotoday-score" title="Relevance score">
            Score {card.score}
          </span>
        </div>
      </header>

      {card.stalePrompt && (
        <div class="mima-dotoday-stale-bar" data-testid="dotoday-stale-prompt" role="status">
          <span>{card.stalePrompt}</span>
          <div class="mima-dotoday-stale-actions">
            <button
              type="button"
              class="mima-dotoday-btn mima-dotoday-btn--subtle"
              onClick={onToggleNextStep}
            >
              Reschedule…
            </button>
            <button
              type="button"
              class="mima-dotoday-btn mima-dotoday-btn--subtle"
              onClick={onHideSession}
            >
              Close (session preview)
            </button>
          </div>
        </div>
      )}

      <div class="mima-dotoday-why" data-testid="dotoday-why">
        <span class="mima-dotoday-why-label">Why here:</span>
        {'whyChips' in card && card.whyChips.length > 0 ? (
          card.whyChips.map((chip) => (
            <span
              key={chip.id}
              data-testid="dotoday-why-chip"
              data-chip-kind={chip.kind}
              class={`mima-dotoday-reason-chip${
                chip.kind === 'event'
                  ? ' mima-dotoday-reason-chip--event'
                  : chip.kind === 'recency'
                    ? ' mima-dotoday-reason-chip--recency'
                    : chip.kind === 'meta'
                      ? ' mima-dotoday-reason-chip--meta'
                      : ''
              }`}
            >
              {chip.label}
            </span>
          ))
        ) : card.topReasons.length > 0 ? (
          card.topReasons.map((reason) => (
            <span
              key={reason.label}
              class={`mima-dotoday-reason-chip${reason.kind === 'event' ? ' mima-dotoday-reason-chip--event' : ''}`}
            >
              {reason.label}
            </span>
          ))
        ) : (
          <span class="mima-dotoday-reason-chip">{card.whyLine.replace(/^Why here:\s*/, '')}</span>
        )}
      </div>

      <div class="mima-dotoday-meta">
        {item.leadSource && <span>Lead: {item.leadSource}</span>}
        {item.trialDate && <span>Trial: {formatMonthDayYear(item.trialDate, today)} ({relDayLong(item.trialDate, today)})</span>}
        {item.lastActionOn && (
          <span>
            Last: {item.lastActionType ?? 'Action'} ({relDayLong(item.lastActionOn, today)})
          </span>
        )}
        {card.audience === 'members' && item.classes.length > 1 && (
          <span>Classes: {item.classes.join(' · ')}</span>
        )}
        {card.audience === 'members' && typeof card.memberSignals.attendancePercent === 'number' && (
          <span>60-day attendance: {card.memberSignals.attendancePercent}%</span>
        )}
      </div>

      {item.actionNeeded ? (
        <p class="mima-dotoday-need">{item.actionNeeded}</p>
      ) : card.hasBlankAction ? (
        <p class="mima-dotoday-need mima-dotoday-need--blank">
          No action text recorded — what&apos;s the next step?
        </p>
      ) : null}

      <div class="mima-dotoday-reply-block">
        <label class="mima-dotoday-block-label" for={`dotoday-reply-${item.id}`}>
          Suggested reply
        </label>
        <textarea
          id={`dotoday-reply-${item.id}`}
          class="mima-dotoday-reply-input"
          data-testid="dotoday-suggested-reply"
          value={replyValue}
          onInput={(e) => onReplyChange((e.currentTarget as HTMLTextAreaElement).value)}
        />
      </div>

      <div class="mima-dotoday-nextstep" data-testid="dotoday-next-step">
        <div class="mima-dotoday-nextstep-row">
          <div class="mima-dotoday-nextstep-text">
            <span class="mima-dotoday-block-label">Suggested next step: </span>
            <strong>{card.suggestedNextStep.actionText}</strong> ·{' '}
            <span>{formatMonthDay(previewDate)}</span>
          </div>
          <button
            type="button"
            class="mima-dotoday-btn mima-dotoday-btn--subtle"
            aria-expanded={nextStepOpen}
            onClick={onToggleNextStep}
          >
            {nextStepOpen ? 'Hide dates' : 'Change date'}
          </button>
        </div>

        {nextStepOpen && (
          <>
            <div class="mima-dotoday-date-chips" role="group" aria-label="Next step date options">
              {DO_TODAY_DATE_CHIPS.map((chip) => {
                const target = chip.daysFromToday !== null ? addDays(today, chip.daysFromToday) : null;
                const active = target ? previewDate === target : customDateOpen;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    class="mima-dotoday-date-chip"
                    data-testid={`dotoday-date-chip-${chip.id}`}
                    aria-pressed={active}
                    onClick={() => {
                      if (target) {
                        onPreviewDate(target);
                        onToggleCustomDate(false);
                      } else {
                        onToggleCustomDate(!customDateOpen);
                      }
                    }}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
            {customDateOpen && (
              <label>
                Pick a date{' '}
                <input
                  type="date"
                  value={previewDate}
                  onInput={(e) => onPreviewDate((e.currentTarget as HTMLInputElement).value)}
                />
              </label>
            )}
            <div class="mima-dotoday-actions">
              <button
                type="button"
                class="mima-dotoday-btn mima-dotoday-btn--subtle"
                onClick={() =>
                  onCopyNextStep(
                    `${displayLeadName(item.name, card.guardianName)} — Next step: ${card.suggestedNextStep.actionText} (by ${previewDate})`,
                  )
                }
              >
                {copiedId === `next:${item.id}` ? 'Copied next step' : 'Copy next step'}
              </button>
            </div>
          </>
        )}
      </div>

      <div class="mima-dotoday-actions">
        <button
          type="button"
          class="mima-dotoday-btn mima-dotoday-btn--primary"
          data-testid="dotoday-history-btn"
          aria-expanded={selected}
          onClick={onOpenHistory}
        >
          History ({card.history.length})
        </button>
        <button
          type="button"
          class="mima-dotoday-btn"
          data-testid="dotoday-copy-reply-btn"
          onClick={() => onCopyReply(replyValue)}
        >
          {copiedId === `reply:${item.id}` ? 'Copied reply' : 'Copy reply'}
        </button>
        <a
          class="mima-dotoday-btn mima-dotoday-btn--subtle"
          data-testid="dotoday-quo-link"
          href={QUO_INBOX_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open in Quo ↗
        </a>
        {confirmDone ? (
          <>
            <button type="button" class="mima-dotoday-btn mima-dotoday-btn--primary" data-testid="dotoday-done-confirm" onClick={() => { setConfirmDone(false); onDone(); }}>
              Yes, close it
            </button>
            <button type="button" class="mima-dotoday-btn mima-dotoday-btn--subtle" onClick={() => setConfirmDone(false)}>Not yet</button>
          </>
        ) : (
          <button type="button" class="mima-dotoday-btn" data-testid="dotoday-done-btn" onClick={() => { setSnoozeOpen(false); setConfirmDone(true); }}>
            Done
          </button>
        )}
        <button type="button" class="mima-dotoday-btn" data-testid="dotoday-snooze-btn" aria-expanded={snoozeOpen} onClick={() => { setConfirmDone(false); setSnoozeOpen((v) => !v); }}>
          Snooze
        </button>
      </div>
      {confirmDone && (
        <p class="mima-dotoday-note" role="status">Done clears the action and due date for {displayLeadName(item.name, card.guardianName)}. Undo is under Today.</p>
      )}
      {snoozeOpen && (
        <div class="mima-dotoday-date-chips" role="group" aria-label="Snooze until" data-testid="dotoday-snooze-chips">
          {[['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7], ['In 2 weeks', 14], ['In a month', 30]].map(([label, days]) => (
            <button key={label as string} type="button" class="mima-dotoday-date-chip" data-testid={`dotoday-snooze-${days}`} onClick={() => { setSnoozeOpen(false); onSnooze(addDays(today, days as number)); }}>
              {label}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}

function ConversationHistoryPane({
  card,
  today,
  guardian,
  onClose,
  onSelectStudent,
}: {
  card: DoTodayRankedCard;
  today: string;
  guardian: { name: string; phone: string | null } | null;
  onClose: () => void;
  onSelectStudent?: (student: AdminStudentName) => void;
}) {
  const directQuo = guardian?.phone ? quoMessageUrl(guardian.phone) : null;
  return (
    <>
      <div
        class="mima-dotoday-history-backdrop"
        data-testid="dotoday-history-backdrop"
        aria-hidden="true"
        onClick={onClose}
      />
      <aside
        class="mima-dotoday-history-pane"
        data-testid="dotoday-history-pane"
        aria-label={`Conversation history for ${displayLeadName(card.item.name, card.guardianName)}`}
      >
        <div class="mima-dotoday-history-head">
          <div>
            <h3>{displayLeadName(card.item.name, card.guardianName)}</h3>
            <small>
              {guardian ? `Guardian: ${guardian.name}` : 'Conversation history & events (newest first)'}
            </small>
          </div>
          <button
            type="button"
            class="mima-dotoday-btn"
            data-testid="dotoday-history-close"
            aria-label="Close conversation history"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div class="mima-dotoday-actions">
          <a
            class="mima-dotoday-btn mima-dotoday-btn--primary"
            href={QUO_INBOX_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open thread in Quo ↗
          </a>
          {directQuo && (
            <a class="mima-dotoday-btn mima-dotoday-btn--subtle" href={directQuo}>
              Quo app
            </a>
          )}
          {onSelectStudent && (
            <button
              type="button"
              class="mima-dotoday-btn mima-dotoday-btn--subtle"
              onClick={() => onSelectStudent({ id: card.item.id, name: card.item.name })}
            >
              Student profile
            </button>
          )}
        </div>

        {card.history.length === 0 ? (
          <p class="mima-admin-empty">
            No Airtable notes or recent events recorded yet. Open Quo to view full text and call history.
          </p>
        ) : (
          <ol class="mima-dotoday-history-list" data-testid="dotoday-history-list">
            {card.history.map((ev) => {
              const badge = DO_TODAY_EVENT_BADGE[ev.kind];
              return (
                <li key={ev.id} class="mima-dotoday-history-item" data-event-kind={ev.kind}>
                  <span class="mima-dotoday-history-icon" aria-hidden="true">
                    {badge.icon}
                  </span>
                  <div>
                    <div class="mima-dotoday-history-meta">
                      <strong>{badge.label}</strong>
                      <span>
                        {formatMonthDayYear(ev.date, today)} ({relDayLong(ev.date, today)})
                      </span>
                    </div>
                    <p class="mima-dotoday-history-summary">{ev.summary}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </aside>
    </>
  );
}
