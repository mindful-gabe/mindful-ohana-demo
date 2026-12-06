// v1.9.1: the "We miss you" (at-risk) and belt-readiness lists, in Office and in Coach mode.
// READ ONLY: active students + current enrollments, then six 30-day attendance windows, one request each (cached
// 10 minutes on this iPad). Check-in drafts go to the Messages review queue (a coach approves + sends, §33);
// promotion notes are copied for Gabe. Nothing is sent or written from here.
import { computed, effect, signal } from '@preact/signals';
import { api, ApiError, type RetentionStudents, type RetentionWindow } from '../api';
import { checkinDraft, concernsOf, mergeWindows, promotionNoteFor, readinessOf, signalsOf, type Concern, type Readiness, type StudentSignals } from '../domain/retention';
import { todayInStudioTz } from '../domain/dates';
import { queueProposal } from './messages';
import { elevation, showToast } from './store';
import { officeStatus } from './office';
import { rosterMode } from './rosterMode';
import { createIdBatcher } from '../lib/idBatcher';

export const RETENTION_TTL_MS = 10 * 60_000;

export const retentionOpen = signal(false);
export const retentionTab = signal<'concerns' | 'belts'>('concerns');
export const retentionStudents = signal<RetentionStudents | null>(null);
export const retentionWindows = signal<RetentionWindow[]>([]);
export const retentionLoading = signal(false);
export const retentionError = signal<string | null>(null);
let loadedAt = 0;
let inflight: Promise<void> | null = null;
/** Guardians per student (read on demand, never stored). */
export const retentionGuardians = signal<Record<string, { name: string; phone: string | null }[] | 'loading' | 'none' | 'error'>>({});
/** v1.14.85 (CALAHR item 7): a guardian look-up never spins longer than this; then the card says so and offers Try again. */
export const GUARDIAN_LOOKUP_CAP_MS = 10_000;
/** Edited drafts (session only) and what was already queued / skipped today (session only). */
export const retentionDrafts = signal<Record<string, string>>({});
export const retentionDone = signal<Record<string, 'queued' | 'skipped'>>({});

const token = () => (elevation.value && elevation.value.expiresAt > Date.now() ? elevation.value.token : null);
const todayOf = () => retentionStudents.value?.today ?? todayInStudioTz();

/** Load (or reuse for 10 minutes). Windows 0-1 first (the at-risk list), then 2-5 (belt readiness). */
export async function loadRetention(force = false, now = Date.now()): Promise<void> {
  if (inflight) return inflight;
  if (!force && retentionStudents.value && now - loadedAt < RETENTION_TTL_MS) return;
  const t = token();
  if (!t) {
    retentionError.value = 'Coach mode timed out. Tap Coach Mode and enter the PIN again.';
    return;
  }
  inflight = (async () => {
    retentionLoading.value = true;
    retentionError.value = null;
    try {
      const st = await api.getRetentionStudents(t);
      const wins: RetentionWindow[] = [];
      for (let w = 0; w < (st.windows || 6); w++) {
        try {
          wins.push(await api.getRetentionWindow(w, t));
        } catch (e) {
          if (w < 2) throw e;
          break; // older windows only sharpen the belt counts; stop quietly
        }
        if (w === 1) {
          retentionStudents.value = st;
          retentionWindows.value = [...wins];
        }
      }
      retentionStudents.value = st;
      retentionWindows.value = wins;
      loadedAt = Date.now();
    } catch (e) {
      retentionError.value = e instanceof ApiError ? (e.status === 404 ? 'The check-in lists are off on this site.' : e.status === 403 ? 'Coach mode timed out. Enter the coach PIN again.' : e.message) : "Couldn't load the lists. Check the connection and try again.";
    } finally {
      retentionLoading.value = false;
      inflight = null;
    }
  })();
  return inflight;
}

export function resetRetention() {
  retentionStudents.value = null;
  retentionWindows.value = [];
  loadedAt = 0;
}

export interface RetentionRow {
  signals: StudentSignals;
  concerns: Concern[];
  readiness: Readiness;
}

export const retentionMerged = computed(() => mergeWindows(retentionWindows.value));

export const retentionRows = computed<RetentionRow[]>(() => {
  const st = retentionStudents.value;
  if (!st) return [];
  const m = retentionMerged.value;
  return st.students.map((s) => {
    const ev = m.events.get(s.id) ?? [];
    const sig = signalsOf(s, st.enrollments, ev, st.today);
    return { signals: sig, concerns: concernsOf(sig, st.today, { fullFrom: m.fullFrom }), readiness: readinessOf(s, ev, st.today, { from: m.from }) };
  });
});

export const concernRows = computed(() =>
  retentionRows.value
    .filter((r) => r.concerns.length)
    .sort((a, b) => Math.max(...b.concerns.map((c) => c.weight)) - Math.max(...a.concerns.map((c) => c.weight)) || a.signals.student.name.localeCompare(b.signals.student.name)),
);
export const openConcernCount = computed(() => concernRows.value.filter((r) => !retentionDone.value[r.signals.student.id]).length);
const LEVEL = { ready: 0, soon: 1, 'not-yet': 2, unknown: 3 } as const;
export const beltRows = computed(() =>
  retentionRows.value
    .filter((r) => r.readiness.level === 'ready' || r.readiness.level === 'soon')
    .sort((a, b) => LEVEL[a.readiness.level] - LEVEL[b.readiness.level] || b.readiness.classesSince - a.readiness.classesSince || a.signals.student.name.localeCompare(b.signals.student.name)),
);
/** Per-student hint for the Coach-mode roster cards (only students on a list). */
export const cardHints = computed(() => {
  const out = new Map<string, { concern?: Concern; readiness?: Readiness }>();
  for (const r of retentionRows.value) {
    const concern = r.concerns[0];
    const ready = r.readiness.level === 'ready' ? r.readiness : undefined;
    if (concern || ready) out.set(r.signals.student.id, { concern, readiness: ready });
  }
  return out;
});

// v1.14.52 (CALAHR round 4, item 1): opening Check-ins used to fire one /guardians request per card (~15 at once), which
// ran into the request brakes (429) and Airtable's 5 per second. Cards now ask within a short window and get ONE batched
// request (up to 25 students); a batch that fails falls back to nothing shown (the card says "no guardian phone").
// v1.14.85 (CALAHR item 7: cards stuck on "To: looking up guardian…"): a card whose look-up could not start (no coach session)
// or failed / took too long now says "couldn't look up" with Try again; "no guardian on file" only when the read answered with none.
const retentionGuardianBatch = createIdBatcher(async (ids) => {
  const t = token();
  let got: Record<string, { guardians: { name: string; phone: string | null }[] }> | null = null;
  try {
    if (t) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      got = await Promise.race([api.getRetentionGuardiansBatch(ids, t), new Promise<null>((r) => { timer = setTimeout(() => r(null), GUARDIAN_LOOKUP_CAP_MS); })]).finally(() => clearTimeout(timer));
    }
  } catch {
    got = null;
  }
  const next = { ...retentionGuardians.value };
  for (const id of ids) {
    if (!got) { next[id] = 'error'; continue; }
    const g = got[id]?.guardians ?? [];
    next[id] = g.length ? g : 'none';
  }
  retentionGuardians.value = next;
});
export function loadRetentionGuardians(studentId: string, force = false): Promise<void> {
  const t = token();
  const cur = retentionGuardians.value[studentId];
  if (!t) {
    retentionGuardians.value = { ...retentionGuardians.value, [studentId]: 'error' };
    return Promise.resolve();
  }
  if (!force && cur && cur !== 'none' && cur !== 'error') return Promise.resolve();
  retentionGuardians.value = { ...retentionGuardians.value, [studentId]: 'loading' };
  return retentionGuardianBatch(studentId);
}
export function retentionGuardianOf(studentId: string) {
  const g = retentionGuardians.value[studentId];
  return Array.isArray(g) ? g[0] : null;
}
export function retentionDraftFor(r: RetentionRow): string {
  const id = r.signals.student.id;
  const edited = retentionDrafts.value[id];
  if (edited !== undefined) return edited;
  return checkinDraft(r.signals, r.concerns[0], retentionGuardianOf(id)?.name ?? null, todayOf());
}
export function editRetentionDraft(studentId: string, text: string) {
  retentionDrafts.value = { ...retentionDrafts.value, [studentId]: text };
}

/** Approve: the check-in goes to the Messages review queue. A coach still approves + sends it with their PIN. */
export function queueCheckin(r: RetentionRow): boolean {
  const id = r.signals.student.id;
  const g = retentionGuardianOf(id);
  const text = retentionDraftFor(r).trim();
  if (!text) return false;
  if (!g?.phone) {
    showToast('No guardian phone on file for this student. Add it in Airtable first.', 'warn', 4200);
    return false;
  }
  queueProposal({
    kind: 'retention-checkin',
    studentName: r.signals.student.name,
    classLabel: r.concerns[0]?.why || 'Check-in',
    date: todayOf(),
    guardianName: g.name,
    guardianPhone: g.phone,
    text,
    note: `${r.concerns.map((c) => c.why).join(' · ')}. Check Quo and the family notes before sending.`,
  });
  retentionDone.value = { ...retentionDone.value, [id]: 'queued' };
  showToast('Sent to the coach review queue (Messages). Nothing was texted yet.');
  return true;
}
export function skipCheckin(studentId: string) {
  retentionDone.value = { ...retentionDone.value, [studentId]: 'skipped' };
}
export function promotionNote(r: RetentionRow): string {
  return promotionNoteFor(r.signals, r.readiness);
}

let stopHints: (() => void) | null = null;
/** Coach mode on (and the lists on for this site): load once in the background for the roster-card chips. */
export function startRetentionHints() {
  stopHints?.();
  stopHints = effect(() => {
    if (rosterMode.value !== 'coach' || !officeStatus.value?.retention || !elevation.value) return;
    queueMicrotask(() => void loadRetention());
  });
}
