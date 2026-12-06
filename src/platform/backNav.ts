// v1.14.27 (Gabe 22 Nov 2026, item 3): the browser Back button (also Cmd+[ and the back swipe) must stay INSIDE the app and
// never sign anyone out. Before, the app had no history entries of its own, so Back left the page (Gabe was logged out).
//
// How: one extra history entry ("guard") sits above the page. Back pops it; the popstate handler then runs the newest Back
// handler (close the student, the previous Admin screen, close Admin, back to the roster ...) and puts the guard back. So
// Back walks back through the app's own screens and, at the roster, simply stays there. Nothing reloads, nothing is lost.
type Handler = () => boolean | void;

const stack: { id: number; fn: Handler }[] = [];
let nextId = 1;
let started = false;
let fallback: Handler | null = null;
const GUARD = { mimaBackGuard: true } as const;

function arm(): void {
  try {
    if (!(history.state && (history.state as { mimaBackGuard?: boolean }).mimaBackGuard)) history.pushState(GUARD, '');
  } catch {
    /* some embedded browsers refuse pushState: Back then behaves as before */
  }
}

/** The Back button was pressed (the guard entry popped): the newest handler that wants it handles it. */
export function handleBack(): void {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].fn() !== false) return;
  }
  fallback?.();
}

function onPop(): void {
  handleBack();
  arm();
}

/** Start once, when the app opens. `atRoot` runs when no screen wants Back (e.g. go back to the roster). */
export function startBackNav(atRoot?: Handler): void {
  if (atRoot) fallback = atRoot;
  if (started || typeof window === 'undefined' || typeof history === 'undefined') return;
  started = true;
  window.addEventListener('popstate', onPop);
  arm();
}

/**
 * A screen that should close (or step back) on Back registers here while it is open; the returned function unregisters it.
 * Return false from the handler to let an older handler take this Back instead.
 */
export function onBack(fn: Handler): () => void {
  const id = nextId++;
  stack.push({ id, fn });
  return () => {
    const i = stack.findIndex((x) => x.id === id);
    if (i >= 0) stack.splice(i, 1);
  };
}

/** Tests only. */
export function resetBackNav(): void {
  stack.length = 0;
  fallback = null;
  if (started && typeof window !== 'undefined') window.removeEventListener('popstate', onPop);
  started = false;
}
