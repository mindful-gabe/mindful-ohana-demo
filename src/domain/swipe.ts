// v1.9.0: swipe the header left/right to change the date, like a calendar.
// Left swipe (finger moves left) = next day; right swipe = previous day. Pure rules here so they can be tested;
// the pointer / wheel wiring lives in src/ui/useHeaderSwipe.ts.

export type SwipeDir = 'next' | 'prev';

export const SWIPE = Object.freeze({
  /** Movement before we decide whether this is a horizontal swipe, a vertical scroll, or just a tap. */
  lockPx: 12,
  /** Horizontal must beat vertical by this ratio to count as a swipe (vertical scrolls never change the day). */
  axisRatio: 1.4,
  /** A slow drag commits once it has travelled this far. */
  commitPx: 64,
  /** A quick flick commits from this far, if fast enough. */
  flickMinPx: 28,
  /** px per ms for a flick. */
  flickVelocity: 0.45,
  /** Trackpad two-finger swipe: total horizontal wheel delta that changes the day. */
  wheelPx: 90,
  /** Trackpad: ignore the inertia tail after a change until the wheel has been quiet this long. */
  wheelQuietMs: 280,
  /** Visual: the date follows the finger at this fraction, capped. */
  followFactor: 0.55,
  followMaxPx: 120,
});

/** Once the pointer moved past lockPx: is this gesture a horizontal swipe ('x'), a scroll ('y'), or undecided (null)? */
export function swipeAxis(dx: number, dy: number): 'x' | 'y' | null {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < SWIPE.lockPx) return null;
  if (ax >= ay * SWIPE.axisRatio) return 'x';
  return 'y';
}

/** On release of a horizontal drag: change the day, or snap back (null). */
export function swipeDecision(dx: number, dy: number, ms: number): SwipeDir | null {
  const ax = Math.abs(dx);
  if (ax < Math.abs(dy) * SWIPE.axisRatio) return null;
  const v = ms > 0 ? ax / ms : 0;
  const ok = ax >= SWIPE.commitPx || (ax >= SWIPE.flickMinPx && v >= SWIPE.flickVelocity);
  if (!ok) return null;
  return dx < 0 ? 'next' : 'prev';
}

/** Trackpad: accumulated wheel deltas -> a day change once past wheelPx (deltaX > 0 = content moves left = next). */
export function wheelDecision(sumDx: number, sumDy: number): SwipeDir | null {
  if (Math.abs(sumDx) < SWIPE.wheelPx || Math.abs(sumDx) < Math.abs(sumDy) * SWIPE.axisRatio) return null;
  return sumDx > 0 ? 'next' : 'prev';
}

/** How far the date label follows the finger while dragging (damped, capped). */
export function followOffset(dx: number): number {
  const v = dx * SWIPE.followFactor;
  return Math.max(-SWIPE.followMaxPx, Math.min(SWIPE.followMaxPx, v));
}

/** Elements a swipe must never start on (typing, the open calendar). */
export function swipeBlockedTarget(el: Element | null): boolean {
  if (!el || typeof (el as Element).closest !== 'function') return false;
  return !!el.closest('input, textarea, select, [contenteditable="true"], .datepicker, .scrim, [data-no-swipe]');
}
