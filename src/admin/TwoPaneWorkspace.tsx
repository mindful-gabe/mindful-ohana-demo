// Two-pane Work Items and Office Inbox workspace (v2 A- design).
// Left list (Medium rows, colored status dot) + always-open tabbed right pane (Action Plan / Convo With AI / Comms) + Giant Go.
// Side by side on iPad landscape (1180x820) and iPad portrait (820x1180); stacks only below 700px.
// Reads/writes ONLY existing Airtable fields; missing schema fields are stubbed locally and explicitly listed.
// Never sends messages, never deletes records, never writes to LIVE Airtable, and leaves the older attendance bell untouched.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { OfficeInboxClient } from '../api/officeInbox';
import {
  botNameFor,
  categoryColor,
  countThreadsForWorkItem,
  CUSTOM_JUDGMENT_LABEL,
  itemMatchesListTab,
  LIST_TABS,
  matchesTwoPaneSearch,
  OFFICE_INBOX_SVC,
  PANE_TABS,
  previewForWorkItem,
  PRIORITY_LABEL,
  priorityRank,
  STATUS_LABELS,
  TWO_PANE_MISSING_FIELDS,
  WORK_ITEMS_SVC,
  type CommsEntry,
  type InboxThreadRow,
  type ListTabKey,
  type OpenClosed,
  type PaneTabKey,
  type StatusLight,
  type SvcJudgment,
  type TwoPaneMode,
  type WorkItemRecord,
} from './twoPaneModel';
import {
  canCloseWorkItem,
  editWorkItemActionPlan,
  editWorkItemCommToAi,
  editWorkItemConvo,
  ensureInboxThreadComms,
  ensureWorkItemDetail,
  loadTwoPaneData,
  markWorkItemConvoSeen,
  saveCommToExistingAddResponse,
  setWorkItemLightStub,
  setWorkItemOpenClosed,
  triggerSimulatedAddComm,
  triggerSimulatedGo,
  twoPaneError,
  twoPaneInboxRows,
  twoPaneLoading,
  twoPaneThreadComms,
  twoPaneWorkItemList,
  twoPaneWorkItems,
  twoPaneWritesOn,
} from './twoPaneStore';
import './twoPane.css';

export interface TwoPaneWorkspaceProps {
  mode: TwoPaneMode;
  onSwitchMode: (mode: TwoPaneMode) => void;
  coachToken?: string;
  inboxClient?: OfficeInboxClient | null;
  /** Override Go/Add animation delay in tests (default uses simulated timers). */
  simDelayMs?: number;
}

interface ListEntry {
  rowId: string;
  workItem: WorkItemRecord;
  thread: InboxThreadRow | null;
  title: string;
  preview: string;
  pinned: boolean;
}

const JUDGMENT_META: Record<SvcJudgment, { cls: string; label: string }> = {
  stock: { cls: 'tp-tg--stock', label: 'Stock' },
  verify: { cls: 'tp-tg--verify', label: 'Verify' },
  custom: { cls: 'tp-tg--custom', label: CUSTOM_JUDGMENT_LABEL },
  bot: { cls: 'tp-tg--bot', label: 'Backend bot via API' },
};

function StatusMark({ light, running, asPill }: { light: StatusLight; running: boolean; asPill: boolean }) {
  const label = STATUS_LABELS[light];
  if (asPill) {
    return <span class={`tp-lp tp-lp--${light}`}>{label}</span>;
  }
  return (
    <span
      class={`tp-dot tp-dot--${light}${running ? ' tp-dot--run' : ''}`}
      role="img"
      aria-label={label}
      title={label}
    />
  );
}

export function TwoPaneWorkspace({
  mode,
  onSwitchMode,
  coachToken,
  inboxClient,
  simDelayMs,
}: TwoPaneWorkspaceProps) {
  const [listTab, setListTab] = useState<ListTabKey>('need');
  const [paneTab, setPaneTab] = useState<PaneTabKey>('ap');
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [pendingCloseId, setPendingCloseId] = useState<string | null>(null);
  const [schemaModalOpen, setSchemaModalOpen] = useState(false);
  const [showStockPill, setShowStockPill] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const schemaBtnRef = useRef<HTMLButtonElement>(null);
  const schemaCloseRef = useRef<HTMLButtonElement>(null);

  const showNotice = (msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4200);
  };

  useEffect(() => () => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
  }, []);

  useEffect(() => {
    void loadTwoPaneData({ coachToken, inboxClient });
  }, [coachToken, inboxClient]);

  // Close schema modal on Escape.
  useEffect(() => {
    if (!schemaModalOpen) return;
    schemaCloseRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSchemaModalOpen(false);
        schemaBtnRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [schemaModalOpen]);

  const workItemList = twoPaneWorkItemList.value;
  const workItemsById = twoPaneWorkItems.value;
  const inboxRows = twoPaneInboxRows.value;
  const threadCommsMap = twoPaneThreadComms.value;
  const loading = twoPaneLoading.value;
  const error = twoPaneError.value;
  const writesOn = twoPaneWritesOn();
  const canClose = canCloseWorkItem();

  // Build unified list entries for the active screen mode.
  const allEntries = useMemo<ListEntry[]>(() => {
    if (mode === 'work-items') {
      return workItemList.map((w) => ({
        rowId: w.id,
        workItem: w,
        thread: null,
        title: w.workItemTitle,
        preview: previewForWorkItem(w),
        pinned: false,
      }));
    }
    const out: ListEntry[] = [];
    for (const t of inboxRows) {
      const w = workItemsById[t.workItemId];
      if (!w) continue;
      out.push({
        rowId: t.id,
        workItem: w,
        thread: t,
        title: t.title,
        preview: t.lastMessage || previewForWorkItem(w),
        pinned: t.pinned,
      });
    }
    return out;
  }, [mode, workItemList, inboxRows, workItemsById]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const w of workItemList) {
      if (w.category) set.add(w.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [workItemList]);

  const baseEntries = useMemo(() => {
    return allEntries.filter((entry) => {
      if (categoryFilter && entry.workItem.category !== categoryFilter) return false;
      const threadSenders = entry.thread?.officeThreadId
        ? (threadCommsMap[entry.thread.officeThreadId] || []).map((c) => c.who || '')
        : undefined;
      return matchesTwoPaneSearch({
        mode,
        query,
        title: entry.title,
        preview: entry.preview,
        workItem: entry.workItem,
        threadSenders,
      });
    });
  }, [allEntries, mode, query, categoryFilter, threadCommsMap]);

  const visibleEntries = useMemo(() => {
    return baseEntries
      .filter((entry) => itemMatchesListTab(entry.workItem, listTab))
      .sort(
        (a, b) =>
          (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
          priorityRank(a.workItem.priority) - priorityRank(b.workItem.priority) ||
          a.title.localeCompare(b.title),
      );
  }, [baseEntries, listTab]);

  // Keep a valid selection so the right pane is ALWAYS open when items exist.
  const selectedEntry = useMemo<ListEntry | null>(() => {
    if (!allEntries.length) return null;
    if (selectedRowId) {
      const exact = allEntries.find((e) => e.rowId === selectedRowId);
      if (exact) return exact;
    }
    return visibleEntries[0] || allEntries[0];
  }, [allEntries, visibleEntries, selectedRowId]);

  // Reset selection cleanly when switching between Work Items and Office Inbox (preserving the same linked Work Item!).
  const prevModeRef = useRef<TwoPaneMode>(mode);
  useEffect(() => {
    if (prevModeRef.current === mode) return;
    prevModeRef.current = mode;
    setPendingCloseId(null);
    const prevSelected = selectedRowId;
    if (mode === 'work-items') {
      const matchedThread = inboxRows.find((t) => t.id === prevSelected);
      setSelectedRowId(matchedThread ? matchedThread.workItemId : visibleEntries[0]?.rowId || allEntries[0]?.rowId || null);
    } else {
      const matchedThread = inboxRows.find((t) => t.workItemId === prevSelected);
      setSelectedRowId(matchedThread ? matchedThread.id : visibleEntries[0]?.rowId || allEntries[0]?.rowId || null);
    }
  }, [mode, inboxRows, visibleEntries, allEntries, selectedRowId]);

  // Lazy-load full Airtable Action Item detail (and Office Inbox entries if applicable) for the selected item.
  const activeWorkItemId = selectedEntry?.workItem.id || null;
  const activeOfficeThreadId = selectedEntry?.thread?.officeThreadId || null;
  useEffect(() => {
    if (activeWorkItemId) void ensureWorkItemDetail(activeWorkItemId, coachToken);
  }, [activeWorkItemId, coachToken]);
  useEffect(() => {
    if (activeOfficeThreadId && inboxClient) void ensureInboxThreadComms(activeOfficeThreadId, inboxClient);
  }, [activeOfficeThreadId, inboxClient]);

  const leftTabAfterUpdate = !!selectedEntry && !visibleEntries.some((e) => e.rowId === selectedEntry.rowId);

  const selectPaneTab = (next: PaneTabKey) => {
    setPaneTab(next);
    if (next === 'convo' && selectedEntry) {
      markWorkItemConvoSeen(selectedEntry.workItem.id);
    }
  };

  const onPaneTabKeyDown = (e: KeyboardEvent, current: PaneTabKey) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const idx = PANE_TABS.findIndex((t) => t.key === current);
    const next = PANE_TABS[(idx + (e.key === 'ArrowRight' ? 1 : PANE_TABS.length - 1)) % PANE_TABS.length].key;
    selectPaneTab(next);
    document.getElementById(`tp-tab-${next}`)?.focus();
  };

  const handleGo = (w: WorkItemRecord) => {
    triggerSimulatedGo(w.id, {
      delayMs: simDelayMs,
      onDone: (msg) => {
        const stillInTab = itemMatchesListTab(
          twoPaneWorkItems.value[w.id] || w,
          listTab,
        );
        showNotice(stillInTab ? msg : `${msg} It left this tab; the pane stays on it.`);
      },
    });
  };

  const handleAddComm = (w: WorkItemRecord) => {
    triggerSimulatedAddComm(w.id, {
      delayMs: simDelayMs,
      onDone: (msg) => showNotice(msg),
    });
  };

  const handleSaveAddResponse = async (w: WorkItemRecord) => {
    const res = await saveCommToExistingAddResponse(w.id);
    showNotice(res.message);
  };

  const handleStatusChange = (w: WorkItemRecord, next: StatusLight) => {
    setWorkItemLightStub(w.id, next);
    showNotice('Status set locally (stubbed — needs new Airtable field: Status). In the full workflow the AI sets it.');
  };

  const handleOpenClosedChange = async (w: WorkItemRecord, next: OpenClosed) => {
    const res = await setWorkItemOpenClosed(w.id, next);
    showNotice(res.message);
  };

  const handleOpenClosedSelect = (w: WorkItemRecord, next: OpenClosed, selectEl: HTMLSelectElement) => {
    if (next === 'Closed') {
      selectEl.value = w.openClosed;
      if (!canClose) {
        showNotice('Only Gabe closes Work Items.');
        return;
      }
      if (w.openClosed !== 'Closed') {
        setPendingCloseId(w.id);
      }
      return;
    }
    setPendingCloseId(null);
    void handleOpenClosedChange(w, next);
  };

  const confirmCloseWorkItem = async (w: WorkItemRecord) => {
    setPendingCloseId(null);
    await handleOpenClosedChange(w, 'Closed');
  };

  const sharedCount = selectedEntry && mode === 'office-inbox'
    ? countThreadsForWorkItem(inboxRows, selectedEntry.workItem.id)
    : 1;

  const commsEntries: CommsEntry[] = useMemo(() => {
    if (!selectedEntry) return [];
    const list: CommsEntry[] = [];
    if (selectedEntry.thread?.officeThreadId) {
      const fromOffice = threadCommsMap[selectedEntry.thread.officeThreadId] || [];
      list.push(...fromOffice);
    }
    list.push(...selectedEntry.workItem.commsEntries);
    return list;
  }, [selectedEntry, threadCommsMap]);

  const svcRows = mode === 'work-items' ? WORK_ITEMS_SVC : OFFICE_INBOX_SVC;

  return (
    <div class="tp-shell" data-testid={`two-pane-${mode}`}>
      <div class="tp-top">
        <span class="tp-logo" aria-hidden="true" />
        <span class="tp-title">
          {mode === 'work-items' ? 'Work Items' : 'Admin Inbox / Messages'}
        </span>
        <div class="tp-switch" role="group" aria-label="Workspace view">
          <button
            type="button"
            aria-pressed={mode === 'work-items'}
            data-testid="tp-switch-work-items"
            onClick={() => onSwitchMode('work-items')}
          >
            Work Items
          </button>
          <button
            type="button"
            aria-pressed={mode === 'office-inbox'}
            data-testid="tp-switch-office-inbox"
            onClick={() => onSwitchMode('office-inbox')}
          >
            Admin Inbox
          </button>
        </div>
        {mode === 'office-inbox' && (
          <span
            class="tp-tnote"
            title="The older attendance Inbox bell is unchanged and is not this screen."
            data-testid="tp-bell-note"
          >
            Attendance bell unchanged
          </span>
        )}
        <div class="tp-top-actions">
          <span class="tp-sim-badge">TEST · Go simulated</span>
          <button
            type="button"
            class="tp-btn"
            disabled={loading}
            data-testid="tp-refresh"
            onClick={() => void loadTwoPaneData({ coachToken, inboxClient, force: true })}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
          <button
            ref={schemaBtnRef}
            type="button"
            class="tp-btn"
            aria-expanded={schemaModalOpen}
            aria-controls="tp-schema-modal"
            data-testid="tp-schema-btn"
            onClick={() => setSchemaModalOpen(true)}
          >
            Missing fields ({TWO_PANE_MISSING_FIELDS.length})
          </button>
        </div>
      </div>

      <div class="tp-tabs">
        <div class="tp-tablist" role="tablist" aria-label="List filters">
          {LIST_TABS.map((t) => {
            const count = baseEntries.filter((e) => itemMatchesListTab(e.workItem, t.key)).length;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                data-testid={`tp-filter-${t.key}`}
                aria-selected={listTab === t.key}
                onClick={() => setListTab(t.key)}
              >
                {t.label} ({count})
              </button>
            );
          })}
        </div>
        <div class="tp-flt">
          <input
            type="search"
            value={query}
            placeholder="Search"
            aria-label="Search"
            data-testid="tp-search"
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
          />
          <select
            value={categoryFilter}
            aria-label="Filter Category"
            data-testid="tp-category-filter"
            onChange={(e) => setCategoryFilter((e.target as HTMLSelectElement).value)}
          >
            <option value="">All categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <span class="tp-cnt" data-testid="tp-count">
            {visibleEntries.length} {visibleEntries.length === 1 ? 'item' : 'items'} · Rows: Medium
          </span>
        </div>
      </div>

      {error && (
        <div class="tp-err" role="alert" data-testid="tp-error">
          <span>{error}</span>
          <button
            type="button"
            class="tp-btn"
            onClick={() => void loadTwoPaneData({ coachToken, inboxClient, force: true })}
          >
            Try again
          </button>
        </div>
      )}

      <div class="tp-app" data-testid="tp-grid">
        <nav class="tp-list" aria-label={mode === 'work-items' ? 'Work Items list' : 'Inbox threads list'} data-testid="tp-list">
          {loading && !allEntries.length ? (
            <div class="tp-empty" role="status">Loading Work Items from TEST Airtable…</div>
          ) : visibleEntries.length === 0 ? (
            <div class="tp-empty">Nothing here. Try All.</div>
          ) : (
            visibleEntries.map((entry) => {
              const isSelected = selectedEntry?.rowId === entry.rowId;
              return (
                <button
                  key={entry.rowId}
                  type="button"
                  class={`tp-row${isSelected ? ' tp-row--sel' : ''}`}
                  aria-current={isSelected ? 'true' : undefined}
                  data-testid={`tp-row-${entry.rowId}`}
                  onClick={() => {
                    setSelectedRowId(entry.rowId);
                    setPendingCloseId(null);
                  }}
                >
                  <StatusMark light={entry.workItem.light} running={entry.workItem.busy} asPill={showStockPill} />
                  <span class="tp-row-tx">
                    <b>
                      {entry.pinned && (
                        <>
                          <span class="tp-pin">Pinned</span>{' '}
                        </>
                      )}
                      {entry.title}
                    </b>
                    <span>{entry.preview}</span>
                  </span>
                  {entry.workItem.openClosed === 'Closed' && <span class="tp-clz">Closed</span>}
                </button>
              );
            })
          )}
        </nav>

        <section class="tp-pane" aria-label="Selected item" data-testid="tp-pane">
          {!selectedEntry ? (
            <div class="tp-empty">
              {loading ? 'Loading…' : 'No Work Items loaded yet. Check MIMA_ACTION_ITEMS or tap Refresh.'}
            </div>
          ) : (
            <>
              <div class="tp-ph">
                <StatusMark light={selectedEntry.workItem.light} running={selectedEntry.workItem.busy} asPill={showStockPill} />
                <h2 data-testid="tp-pane-title">{selectedEntry.title}</h2>
                {selectedEntry.pinned && (
                  <span class="tp-pin" data-testid="tp-pane-pinned">
                    Pinned
                  </span>
                )}
                <span
                  class="tp-chip"
                  style={{ background: categoryColor(selectedEntry.workItem.category) }}
                  title="Reads existing Airtable Category (Topic Category schema field not created yet)"
                >
                  {selectedEntry.workItem.category}
                </span>
                <div class="tp-ph-sp">
                  <label>
                    Status (AI sets it)
                    <select
                      aria-label="Status"
                      data-testid="tp-status-select"
                      value={selectedEntry.workItem.light}
                      onChange={(e) => handleStatusChange(selectedEntry.workItem, (e.target as HTMLSelectElement).value as StatusLight)}
                    >
                      {(['red', 'yellow', 'green'] as StatusLight[]).map((k) => (
                        <option key={k} value={k}>
                          {STATUS_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {canClose ? (
                    <label>
                      Open / Closed (only Gabe)
                      <select
                        aria-label="Open or Closed"
                        data-testid="tp-open-closed-select"
                        value={selectedEntry.workItem.openClosed}
                        onChange={(e) => {
                          const sel = e.target as HTMLSelectElement;
                          handleOpenClosedSelect(selectedEntry.workItem, sel.value as OpenClosed, sel);
                        }}
                      >
                        <option value="Open">Open</option>
                        <option value="Closed">Closed</option>
                      </select>
                    </label>
                  ) : selectedEntry.workItem.openClosed === 'Closed' ? (
                    <div class="tp-open-readonly">
                      <span class="tp-field-label">Open / Closed</span>
                      <button
                        type="button"
                        class="tp-btn"
                        data-testid="tp-reopen-btn"
                        onClick={() => void handleOpenClosedChange(selectedEntry.workItem, 'Open')}
                      >
                        Reopen
                      </button>
                    </div>
                  ) : (
                    <div class="tp-open-readonly" data-testid="tp-open-closed-readonly">
                      <span class="tp-field-label">Open / Closed</span>
                      <span class="tp-readonly-pill">Open · Only Gabe closes</span>
                    </div>
                  )}
                </div>
              </div>

              {canClose && pendingCloseId === selectedEntry.workItem.id && selectedEntry.workItem.openClosed === 'Open' && (
                <div class="tp-confirm" role="alertdialog" aria-label="Confirm closing this item" data-testid="tp-close-confirm">
                  <span>Close this item?</span>
                  <div class="tp-confirm-actions">
                    <button
                      type="button"
                      class="tp-btn tp-btn--primary"
                      data-testid="tp-close-confirm-yes"
                      onClick={() => void confirmCloseWorkItem(selectedEntry.workItem)}
                    >
                      Yes, close
                    </button>
                    <button
                      type="button"
                      class="tp-btn"
                      data-testid="tp-close-confirm-cancel"
                      onClick={() => setPendingCloseId(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div class="tp-sub" data-testid="tp-pane-sub">
                {mode === 'office-inbox' && selectedEntry.thread ? (
                  <>
                    {selectedEntry.thread.kind} ·{' '}
                    {selectedEntry.workItem.studentName && (
                      <>
                        Student: <b>{selectedEntry.workItem.studentName}</b> ·{' '}
                      </>
                    )}
                    {PRIORITY_LABEL[selectedEntry.workItem.priority] || selectedEntry.workItem.priority} · Record{' '}
                    <code>{selectedEntry.workItem.id}</code>
                  </>
                ) : selectedEntry.workItem.studentName ? (
                  <>
                    Student: <b>{selectedEntry.workItem.studentName}</b>
                    {selectedEntry.workItem.studentType ? ` (${selectedEntry.workItem.studentType})` : ''} · Guardian 1:{' '}
                    <b>{selectedEntry.workItem.guardian1 || 'Not listed'}</b>, contact details not shown ·{' '}
                    {PRIORITY_LABEL[selectedEntry.workItem.priority] || selectedEntry.workItem.priority} · Record{' '}
                    <code>{selectedEntry.workItem.id}</code>
                  </>
                ) : (
                  <>
                    Team item · {PRIORITY_LABEL[selectedEntry.workItem.priority] || selectedEntry.workItem.priority} · Record{' '}
                    <code>{selectedEntry.workItem.id}</code>
                  </>
                )}
                {selectedEntry.workItem.detailLoading && ' · Loading details…'}
                {leftTabAfterUpdate && (
                  <>
                    {' '}· <b>Left this tab; pane stays on it</b>
                  </>
                )}
              </div>

              <div class="tp-pt" role="tablist" aria-label="Record sections">
                {PANE_TABS.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    id={`tp-tab-${t.key}`}
                    data-testid={`tp-pane-tab-${t.key}`}
                    aria-selected={paneTab === t.key}
                    tabIndex={paneTab === t.key ? 0 : -1}
                    onClick={() => selectPaneTab(t.key)}
                    onKeyDown={(e) => onPaneTabKeyDown(e, t.key)}
                  >
                    {t.label}
                    {t.key === 'convo' && selectedEntry.workItem.hasNewConvo && (
                      <span class="tp-pt-new" title="New AI entry" data-testid="tp-convo-new-dot" />
                    )}
                  </button>
                ))}
              </div>

              <div
                class={`tp-pb${paneTab === 'ap' ? ' tp-pb--fix' : ''}`}
                role="tabpanel"
                aria-labelledby={`tp-tab-${paneTab}`}
              >
                {paneTab === 'ap' && (
                  <>
                    <div class="tp-aph" data-testid="tp-ap-header">
                      <span>
                        {mode === 'office-inbox' ? (
                          <>
                            Action Plan - linked Work Item:{' '}
                            <b style={{ color: 'var(--tp-ink)' }}>{selectedEntry.workItem.workItemTitle}</b>
                            {sharedCount > 1 && (
                              <span class="tp-aph-shared">
                                {' '}(shared by {sharedCount} threads: one card, one Go)
                              </span>
                            )}
                          </>
                        ) : (
                          'Action Plan'
                        )}
                      </span>
                      <span class="tp-stub-tag">Stubbed · needs Action Plan field</span>
                      {selectedEntry.workItem.lastGoSummary && (
                        <span class="tp-res" role="status" data-testid="tp-go-result">
                          <b>Go ran (simulated):</b> {selectedEntry.workItem.lastGoSummary}{' '}
                          <button
                            type="button"
                            class="tp-lk"
                            data-testid="tp-see-convo"
                            onClick={() => selectPaneTab('convo')}
                          >
                            See Convo
                          </button>
                        </span>
                      )}
                    </div>
                    <div class="tp-apx">
                      <textarea
                        class="tp-textarea"
                        aria-label="Action Plan"
                        data-testid="tp-action-plan"
                        value={selectedEntry.workItem.actionPlan}
                        placeholder="Action Plan is empty. The AI cleared it, or nothing new is proposed. Go does nothing until there is a plan here."
                        onInput={(e) =>
                          editWorkItemActionPlan(selectedEntry.workItem.id, (e.target as HTMLTextAreaElement).value)
                        }
                      />
                      <div class="tp-goc">
                        <button
                          type="button"
                          class="tp-go"
                          data-testid="tp-go-btn"
                          disabled={selectedEntry.workItem.busy}
                          onClick={() => handleGo(selectedEntry.workItem)}
                        >
                          {selectedEntry.workItem.busy ? 'Running…' : 'Go'}
                        </button>
                        <p>
                          Runs: <b>Grok Bot</b> now
                          <br />
                          Later: <b>{botNameFor(selectedEntry.workItem)}</b>
                        </p>
                        <p class="tp-simn">Simulated. Nothing sends. Stays Open.</p>
                        <p class="tp-cust" data-testid="tp-custom-note">
                          <span class="tp-info-icon" aria-hidden="true">i</span>
                          <span>{CUSTOM_JUDGMENT_LABEL}</span>
                        </p>
                      </div>
                    </div>
                  </>
                )}

                {paneTab === 'convo' && (
                  <>
                    <div class="tp-lbl">
                      <span>
                        Convo With AI On This Work Item
                        {mode === 'office-inbox' ? ` · ${selectedEntry.workItem.workItemTitle}` : ''}
                      </span>
                      <span class="tp-stub-tag">Reads AI chat log · writes stubbed (needs Convo With AI)</span>
                    </div>
                    <textarea
                      class="tp-textarea tp-cv"
                      aria-label="Convo With AI On This Work Item"
                      data-testid="tp-convo-text"
                      value={selectedEntry.workItem.convo}
                      placeholder="No AI conversation logged yet."
                      onInput={(e) =>
                        editWorkItemConvo(selectedEntry.workItem.id, (e.target as HTMLTextAreaElement).value)
                      }
                    />
                    <div class="tp-lbl">
                      <span>Comm to the AI</span>
                      <span class="tp-stub-tag">Stubbed · needs Comm to the AI field</span>
                    </div>
                    <div class="tp-cta">
                      <textarea
                        class="tp-textarea"
                        aria-label="Comm to the AI"
                        data-testid="tp-comm-to-ai"
                        value={selectedEntry.workItem.commToAi}
                        placeholder="Type a note for the AI…"
                        onInput={(e) =>
                          editWorkItemCommToAi(selectedEntry.workItem.id, (e.target as HTMLTextAreaElement).value)
                        }
                      />
                      <div class="tp-cta-btns">
                        <button
                          type="button"
                          class="tp-btn"
                          data-testid="tp-add-comm-btn"
                          disabled={selectedEntry.workItem.addBusy}
                          onClick={() => handleAddComm(selectedEntry.workItem)}
                        >
                          {selectedEntry.workItem.addBusy ? 'Automation running…' : '+ Add Comm to Convo With AI'}
                        </button>
                        {writesOn && selectedEntry.workItem.isAirtableRecord && (
                          <button
                            type="button"
                            class="tp-btn tp-btn--primary"
                            data-testid="tp-save-add-response"
                            disabled={selectedEntry.workItem.commToAi === selectedEntry.workItem.savedAddResponse}
                            onClick={() => void handleSaveAddResponse(selectedEntry.workItem)}
                          >
                            Save to Add response (TEST)
                          </button>
                        )}
                        <p class="tp-hint">
                          Simulated. Adds your note to Convo With AI, then clears Comm to the AI.
                        </p>
                      </div>
                    </div>
                  </>
                )}

                {paneTab === 'comms' && (
                  <>
                    <div class="tp-lbl">
                      <span>Comms (chronological log · no phones or emails shown)</span>
                    </div>
                    <div class="tp-rte" data-testid="tp-comms-log" aria-label="Comms">
                      {commsEntries.length === 0 ? (
                        <div class="tp-empty">
                          No communication log entries on this record yet. Go writes to Convo With AI, not Comms.
                        </div>
                      ) : (
                        commsEntries.map((c) => (
                          <div key={c.id} class="tp-msg">
                            {(c.when || c.who) && (
                              <div class="tp-msg-head">
                                {[c.when, c.who].filter(Boolean).join(' · ')}
                              </div>
                            )}
                            <p class="tp-msg-body">{c.text}</p>
                            {c.links && c.links.length > 0 && (
                              <div class="tp-msg-links">
                                {c.links.map((lk, idx) =>
                                  lk.placeholder ? (
                                    <a
                                      key={idx}
                                      href={lk.href}
                                      data-testid="tp-placeholder-link"
                                      onClick={(e) => {
                                        e.preventDefault();
                                        showNotice(`Placeholder link (${lk.href}). The real link opens the form responses.`);
                                      }}
                                    >
                                      {lk.label}
                                    </a>
                                  ) : (
                                    <a key={idx} href={lk.href} target="_blank" rel="noopener noreferrer">
                                      {lk.label} ↗
                                    </a>
                                  ),
                                )}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {schemaModalOpen && (
        <div
          id="tp-schema-modal"
          class="tp-modal-backdrop"
          data-testid="tp-schema-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSchemaModalOpen(false);
              schemaBtnRef.current?.focus();
            }
          }}
        >
          <div class="tp-modal" role="dialog" aria-modal="true" aria-labelledby="tp-schema-title">
            <header>
              <h3 id="tp-schema-title">
                Missing Airtable Schema Fields &amp; Stock / Verify / Custom ({mode === 'work-items' ? 'Work Items' : 'Admin Inbox'})
              </h3>
              <button
                ref={schemaCloseRef}
                type="button"
                class="tp-btn"
                data-testid="tp-schema-close"
                onClick={() => {
                  setSchemaModalOpen(false);
                  schemaBtnRef.current?.focus();
                }}
              >
                Close
              </button>
            </header>
            <div class="tp-not">
              <b>Schema status:</b> Reads and writes ONLY Airtable fields that already exist. None of the 7 missing fields below were created. No LIVE Airtable writes, no sends, no deletes. The older attendance Inbox bell screen is unchanged.
            </div>
            <h4>Missing Airtable fields (stubbed in UI)</h4>
            <table>
              <thead>
                <tr>
                  <th>Missing field</th>
                  <th>Existing field bridge</th>
                  <th>Current UI stub behavior</th>
                </tr>
              </thead>
              <tbody>
                {TWO_PANE_MISSING_FIELDS.map((item) => (
                  <tr key={item.field}>
                    <td><b>{item.field}</b></td>
                    <td>{item.existingBridge}</td>
                    <td>{item.stubBehavior}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <h4>Stock / Verify / Custom</h4>
            <table>
              <thead>
                <tr>
                  <th>Piece</th>
                  <th>Judgment</th>
                  <th>Why / stock fallback</th>
                </tr>
              </thead>
              <tbody>
                {svcRows.map((row) => (
                  <tr key={row.piece}>
                    <td><b>{row.piece}</b></td>
                    <td>
                      <span class={`tp-tg ${JUDGMENT_META[row.judgment].cls}`}>
                        {JUDGMENT_META[row.judgment].label}
                      </span>
                    </td>
                    <td>{row.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <label class="tp-modal-toggle">
              <input
                type="checkbox"
                checked={showStockPill}
                data-testid="tp-pill-toggle"
                onChange={(e) => setShowStockPill((e.target as HTMLInputElement).checked)}
              />
              Show the stock colored Status pill instead of the tiny dot
            </label>
          </div>
        </div>
      )}

      {toast && (
        <div class="tp-toast" role="status" aria-live="polite" data-testid="tp-toast">
          {toast}
        </div>
      )}
    </div>
  );
}

export default TwoPaneWorkspace;
