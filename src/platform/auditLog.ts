// Platform phase 2: this iPad's write log (Coach mode > "This iPad's changes").
//
// LOCAL ONLY. Each change a coach makes on this iPad gets one line: when, which student, what, and whether it is
// synced / waiting / failed / dropped. It lives in this iPad's storage (IndexedDB + localStorage mirror, see
// durable.ts), keeps 14 days (and at most 400 lines), and is NEVER sent anywhere: no beacon, no API call, no export.
// It is a view for coaches, not a source of truth; Airtable stays the record.
import { signal } from '@preact/signals';
import { durableGet, durableSet } from './durable';

export type AuditState = 'waiting' | 'synced' | 'failed' | 'dropped';

export interface AuditLine {
  /** queue key (or direct:<id>), plus the queue version that this line describes */
  key: string;
  version: number;
  at: number;
  /** when the state last changed */
  doneAt?: number;
  name: string;
  action: string;
  state: AuditState;
  /** short reason for failed / dropped, or "changed N times" */
  detail?: string;
  /** how many taps this one write stands for (rapid taps on the same card become one write) */
  taps?: number;
}

export const AUDIT_KEEP_MS = 14 * 86_400_000;
export const AUDIT_MAX = 400;

export const auditLines = signal<AuditLine[]>([]);
let storeKey = 'audit:mima:v1';
let loaded = false;
let loading: Promise<void> | null = null;
let clock: () => number = () => Date.now();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function configureAudit(opts: { gymId?: string; now?: () => number } = {}) {
  if (opts.gymId) storeKey = `audit:${opts.gymId}:v1`;
  if (opts.now) clock = opts.now;
}

export function pruneAudit(lines: AuditLine[], now: number): AuditLine[] {
  const cut = now - AUDIT_KEEP_MS;
  const kept = lines.filter((l) => l && typeof l.at === 'number' && l.at >= cut);
  return kept.length > AUDIT_MAX ? kept.slice(kept.length - AUDIT_MAX) : kept;
}

export function loadAudit(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    try {
      const v = (await durableGet<AuditLine[]>(storeKey)).value;
      const saved = Array.isArray(v) ? v : [];
      // Lines written before the load finished (rare) are kept after the saved ones.
      const seen = new Set(auditLines.peek().map((l) => `${l.key}#${l.version}`));
      auditLines.value = pruneAudit([...saved.filter((l) => !seen.has(`${l.key}#${l.version}`)), ...auditLines.peek()], clock());
    } catch {
      /* start empty */
    }
    loaded = true;
  })();
  return loading;
}

function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void flushAudit();
  }, 250);
}
export async function flushAudit(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  await durableSet(storeKey, auditLines.peek()).catch(() => false);
}

function commit(next: AuditLine[]) {
  auditLines.value = pruneAudit(next, clock());
  save();
}

/** A change was queued. A newer value for a line that is still waiting replaces it (one write, several taps). */
export function auditQueued(key: string, version: number, name: string, action: string) {
  const lines = auditLines.peek();
  const i = findLastIndex(lines, (l) => l.key === key && (l.state === 'waiting' || l.state === 'failed'));
  const at = clock();
  if (i >= 0) {
    const prev = lines[i];
    const taps = (prev.taps ?? 1) + 1;
    const next = lines.slice();
    next.splice(i, 1);
    next.push({ ...prev, version, at, name: name || prev.name, action, state: 'waiting', detail: undefined, taps, doneAt: undefined });
    commit(next);
    return;
  }
  commit([...lines, { key, version, at, name, action, state: 'waiting', taps: 1 }]);
}

/** The queue finished (or gave up on) one entry. Only the line for that exact version changes. */
export function auditResult(key: string, version: number | null, state: AuditState, detail?: string) {
  const lines = auditLines.peek();
  const i = findLastIndex(lines, (l) => l.key === key && (version == null || l.version === version) && l.state !== 'synced');
  if (i < 0) return;
  const next = lines.slice();
  next[i] = { ...lines[i], state, detail: detail ? detail.slice(0, 140) : undefined, doneAt: clock() };
  commit(next);
}

/** A failed entry was put back in the queue (Retry). */
export function auditRetry(key: string) {
  auditResult(key, null, 'waiting');
}

/** A write that does not go through the queue (hide from roster, profile photo): logged with its result. */
export function auditDirect(name: string, action: string, state: AuditState, detail?: string) {
  const at = clock();
  commit([...auditLines.peek(), { key: `direct:${at.toString(36)}:${Math.random().toString(36).slice(2, 7)}`, version: 1, at, name, action, state, detail, doneAt: at }]);
}

/** Tests / Test tools. */
export function resetAuditForTests() {
  auditLines.value = [];
  loaded = false;
  loading = null;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
}

function findLastIndex<T>(arr: T[], fn: (t: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) if (fn(arr[i])) return i;
  return -1;
}

/** Group lines by day (newest first) for the screen. */
export function auditByDay(lines: AuditLine[], dayOf: (ms: number) => string): Array<{ day: string; lines: AuditLine[] }> {
  const out: Array<{ day: string; lines: AuditLine[] }> = [];
  for (const l of [...lines].sort((a, b) => b.at - a.at)) {
    const d = dayOf(l.at);
    const last = out[out.length - 1];
    if (last && last.day === d) last.lines.push(l);
    else out.push({ day: d, lines: [l] });
  }
  return out;
}

export function auditCounts(lines: AuditLine[]): Record<AuditState, number> {
  const c: Record<AuditState, number> = { waiting: 0, synced: 0, failed: 0, dropped: 0 };
  for (const l of lines) c[l.state]++;
  return c;
}
