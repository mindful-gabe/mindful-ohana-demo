// Platform phase 2: "New version, tap to update" + safe auto-reload.
//
// When /version.json shows a newer build (src/state/appUpdate.ts), the roster shows a gentle banner. The app reloads
// BY ITSELF only when updateSafety() says every one of these is true:
//   - nothing is queued and nothing is being sent (the queue is also kept on the iPad, so even a reload would not
//     lose it, but we never reload with work outstanding),
//   - no coach screen: not in Coach mode, no coach/admin PIN session, on the roster (not a student/coach page),
//   - no modal: no PIN pad, picker, sheet, dialog or popup on screen, and no text box being typed in,
//   - the iPad has been left alone for a minute (or is still on the studio passcode lock).
// Tapping the banner updates on purpose: it first tries to send what is queued (up to 8 s), saves the queue, then
// reloads. Anything still unsent stays queued on the iPad and goes out after the reload.
// Pure parts live here so they are easy to test; App.tsx supplies the live inputs.

export interface UpdateSafetyInput {
  locked: boolean;
  queued: number;
  sending: boolean;
  routeName: string;
  coachMode: boolean;
  elevated: boolean;
  pinPrompt: boolean;
  picker: boolean;
  domModal: boolean;
  typing: boolean;
  idleMs: number;
}

export const AUTO_UPDATE_IDLE_MS = 60_000;
export const RECHECK_MS = 30_000;
export const FLUSH_WAIT_MS = 8_000;

export type UpdateBlocker = 'queued' | 'sending' | 'coach' | 'screen' | 'modal' | 'typing' | 'busy';

/** Why an automatic reload must wait (empty list = safe). */
export function updateBlockers(i: UpdateSafetyInput): UpdateBlocker[] {
  const out: UpdateBlocker[] = [];
  if (i.queued > 0) out.push('queued');
  if (i.sending) out.push('sending');
  if (i.pinPrompt || i.picker || i.domModal) out.push('modal');
  if (i.typing) out.push('typing');
  if (i.locked) return out; // the lock screen: no coach screen can be open, no need to wait for idle
  if (i.coachMode || i.elevated) out.push('coach');
  if (i.routeName !== 'roster') out.push('screen');
  if (i.idleMs < AUTO_UPDATE_IDLE_MS) out.push('busy');
  return out;
}

export function updateSafety(i: UpdateSafetyInput): boolean {
  return updateBlockers(i).length === 0;
}

/** Anything modal on screen (sheets, PIN pads, popups, dialogs). */
export const MODAL_SELECTOR = '.modal-wrap, .sheet-overlay, .sheet, .scrim, [role="dialog"], [aria-modal="true"]';
export function domHasModal(doc: Document | undefined = typeof document === 'undefined' ? undefined : document): boolean {
  if (!doc) return false;
  try {
    return !!doc.querySelector(MODAL_SELECTOR);
  } catch {
    return true; // unsure: wait
  }
}
export function domTyping(doc: Document | undefined = typeof document === 'undefined' ? undefined : document): boolean {
  const el = doc?.activeElement as HTMLElement | null | undefined;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && !['button', 'checkbox', 'radio'].includes((el as HTMLInputElement).type)) || el.isContentEditable === true;
}

let lastTouch = Date.now();
let touchInstalled = false;
export function installIdleTracker(): void {
  if (touchInstalled || typeof window === 'undefined') return;
  touchInstalled = true;
  const bump = () => {
    lastTouch = Date.now();
  };
  for (const ev of ['pointerdown', 'touchstart', 'keydown', 'wheel']) window.addEventListener(ev, bump, { passive: true, capture: true });
}
export const idleMs = () => Date.now() - lastTouch;
/** Tests. */
export function setLastTouch(ms: number) {
  lastTouch = ms;
}

let recheck: ReturnType<typeof setInterval> | null = null;
/**
 * While a newer version is waiting, re-check every 30 s (the 5-minute version poll alone could leave the iPad on the
 * old build for a whole class after it goes idle).
 */
export function startUpdateRecheck(opts: { available: () => boolean; safe: () => boolean; apply: () => void; everyMs?: number }): () => void {
  if (recheck) clearInterval(recheck);
  recheck = setInterval(() => {
    try {
      if (opts.available() && opts.safe()) opts.apply();
    } catch {
      /* try again next time */
    }
  }, opts.everyMs ?? RECHECK_MS);
  return () => {
    if (recheck) clearInterval(recheck);
    recheck = null;
  };
}

/**
 * The tap path: send what is queued first (bounded), make sure the queue is saved, then update.
 * Never drops queued work: whatever is left is already in durable storage and is sent after the reload.
 */
export async function updateNow(deps: {
  queued: () => number;
  online: () => boolean;
  wake: () => void;
  persist: () => Promise<void>;
  apply: () => Promise<void>;
  waitMs?: number;
  stepMs?: number;
}): Promise<{ leftQueued: number }> {
  const until = Date.now() + (deps.waitMs ?? FLUSH_WAIT_MS);
  if (deps.queued() > 0 && deps.online()) {
    deps.wake();
    while (deps.queued() > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, deps.stepMs ?? 200));
  }
  await deps.persist().catch(() => undefined);
  const leftQueued = deps.queued();
  await deps.apply();
  return { leftQueued };
}
