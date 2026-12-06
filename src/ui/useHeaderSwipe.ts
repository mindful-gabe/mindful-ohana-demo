// v1.9.0: swipe / drag / trackpad-swipe the header to change the day, with a slide animation.
// Touch (iPad, iPhone) and mouse drag use pointer events; a laptop trackpad's two-finger swipe arrives as
// horizontal wheel events. Taps and vertical scrolls never change the day (see src/domain/swipe.ts).
import { useEffect } from 'preact/hooks';
import type { RefObject } from 'preact';
import { SWIPE, followOffset, swipeAxis, swipeBlockedTarget, swipeDecision, wheelDecision, type SwipeDir } from '../domain/swipe';
import { datePickerOpen, selectDate, selectedDate, today } from '../state/store';
import { classDayCounts, classDayOpts } from '../state/classDays';
import { nextClassDay } from '../domain/classDays';

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Moves the selected date one day and slides the date label: out the way the finger went, in from the other side. */
export function stepDay(dir: SwipeDir, label: HTMLElement | null) {
  // v1.14.18 (Gabe): skip days with no classes. v1.14.19 (Gabe item 2): with the server's schedule and closures too, and a
  // date that still loads empty moves on the same way (selectDate auto), so a swipe never lands on a date with no classes.
  const target = nextClassDay(selectedDate.value, dir, classDayCounts.value, classDayOpts(today.value));
  if (!label || reducedMotion()) {
    if (label) label.style.transform = '';
    selectDate(target, { auto: dir });
    return;
  }
  const out = dir === 'next' ? -80 : 80;
  label.classList.remove('dateheader--dragging');
  label.classList.add('dateheader--settle');
  label.style.transform = `translateX(${out}px)`;
  label.style.opacity = '0';
  window.setTimeout(() => {
    selectDate(target, { auto: dir });
    label.classList.remove('dateheader--settle');
    label.style.transform = `translateX(${-out}px)`;
    void label.offsetWidth; // reflow so the slide-in animates
    label.classList.add('dateheader--settle');
    label.style.transform = 'translateX(0)';
    label.style.opacity = '1';
    window.setTimeout(() => label.classList.remove('dateheader--settle'), 220);
  }, 150);
}

function settleBack(label: HTMLElement | null) {
  if (!label) return;
  label.classList.remove('dateheader--dragging');
  label.classList.add('dateheader--settle');
  label.style.transform = 'translateX(0)';
  label.style.opacity = '1';
  window.setTimeout(() => label.classList.remove('dateheader--settle'), 220);
}

export function useHeaderSwipe(ref: RefObject<HTMLElement>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const label = () => el.querySelector<HTMLElement>('.dateheader');
    let start: { x: number; y: number; t: number; id: number } | null = null;
    let axis: 'x' | 'y' | null = null;

    const swallowNextClick = () => {
      const stop = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
      };
      window.addEventListener('click', stop, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 80);
    };

    // v1.10.2 (Gabe, 18 Nov 2026: "the swipe across the top doesn't seem to be working" on the older iPad):
    // fingers now use TOUCH events (every iOS version, and touchmove can stop the page from taking the gesture);
    // pointer events are kept for the mouse, pen and trackpad click-drag only. Both feed the same begin/move/end.
    const begin = (x: number, y: number, t: number, id: number, target: EventTarget | null) => {
      if (datePickerOpen.value || swipeBlockedTarget(target as Element)) return false;
      start = { x, y, t, id };
      axis = null;
      return true;
    };
    /** Returns true while this is a horizontal swipe (the caller then stops the browser's default). */
    const move = (x: number, y: number, capture?: () => void): boolean => {
      if (!start) return false;
      const dx = x - start.x;
      const dy = y - start.y;
      if (!axis) {
        axis = swipeAxis(dx, dy);
        if (axis === 'y') {
          start = null; // a scroll: let the page have it
          return false;
        }
        if (axis === 'x') {
          el.classList.add('topbar--swiping');
          capture?.();
          label()?.classList.add('dateheader--dragging');
        }
      }
      if (axis === 'x') {
        const l = label();
        if (l) {
          l.style.transform = `translateX(${followOffset(dx)}px)`;
          l.style.opacity = String(1 - Math.min(0.55, Math.abs(dx) / 260));
        }
        return true;
      }
      return false;
    };
    const end = (x: number | null, y: number | null, t: number) => {
      if (!start) return;
      const s = start;
      start = null;
      el.classList.remove('topbar--swiping');
      if (axis !== 'x') return; // a tap: the date button's own click opens the calendar as before
      swallowNextClick(); // a drag that started on the date button must not also open the calendar
      const dir = x == null || y == null ? null : swipeDecision(x - s.x, y - s.y, t - s.t);
      if (dir) stepDay(dir, label());
      else settleBack(label());
    };

    // Touch (iPad / iPhone fingers).
    let lastTouchAt = -Infinity;
    const touchOf = (e: TouchEvent, id: number) => {
      for (let i = 0; i < e.changedTouches.length; i++) if (e.changedTouches[i].identifier === id) return e.changedTouches[i];
      return null;
    };
    const onTouchStart = (e: TouchEvent) => {
      lastTouchAt = Date.now();
      if (e.touches.length !== 1) {
        if (start) end(null, null, e.timeStamp); // a second finger: not a swipe
        return;
      }
      const t0 = e.touches[0];
      begin(t0.clientX, t0.clientY, e.timeStamp, t0.identifier, e.target);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!start) return;
      const t1 = touchOf(e, start.id);
      if (!t1) return;
      if (move(t1.clientX, t1.clientY) && e.cancelable) e.preventDefault();
    };
    const onTouchEnd = (e: TouchEvent) => {
      lastTouchAt = Date.now();
      if (!start) return;
      const t1 = touchOf(e, start.id);
      if (!t1) return;
      if (e.type === 'touchcancel') end(null, null, e.timeStamp);
      else end(t1.clientX, t1.clientY, e.timeStamp);
    };

    // Mouse / pen / trackpad click-drag. Finger pointers are ignored when touch events exist (no double handling).
    const touchCapable = typeof window !== 'undefined' && 'ontouchstart' in window;
    const fingerHandledByTouch = (e: PointerEvent) => (e.pointerType === 'touch' && touchCapable) || Date.now() - lastTouchAt < 600;
    const onDown = (e: PointerEvent) => {
      if (fingerHandledByTouch(e)) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      begin(e.clientX, e.clientY, e.timeStamp, e.pointerId, e.target);
    };
    const onMove = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id || fingerHandledByTouch(e)) return;
      const horizontal = move(e.clientX, e.clientY, () => {
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* old Safari */
        }
      });
      if (horizontal && e.cancelable) e.preventDefault();
    };
    const onUp = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id || fingerHandledByTouch(e)) return;
      if (e.type === 'pointercancel') end(null, null, e.timeStamp);
      else end(e.clientX, e.clientY, e.timeStamp);
    };

    // Trackpad two-finger swipe (laptop): horizontal wheel deltas.
    let sumX = 0;
    let sumY = 0;
    let lastWheel = 0;
    let cooling = false;
    const onWheel = (e: WheelEvent) => {
      if (datePickerOpen.value) return;
      const now = e.timeStamp;
      if (now - lastWheel > SWIPE.wheelQuietMs) {
        sumX = 0;
        sumY = 0;
        cooling = false;
      }
      lastWheel = now;
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) {
        sumY += e.deltaY;
        return;
      }
      e.preventDefault(); // keep the browser's back/forward swipe out of it
      if (cooling) return;
      sumX += e.deltaX;
      sumY += e.deltaY;
      const dir = wheelDecision(sumX, sumY);
      if (dir) {
        cooling = true; // one day per gesture; the inertia tail is ignored
        stepDay(dir, label());
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (datePickerOpen.value || swipeBlockedTarget(e.target as Element)) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        stepDay(e.key === 'ArrowRight' ? 'next' : 'prev', label());
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false }); // must be able to preventDefault once horizontal
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    const hasPointer = typeof window !== 'undefined' && 'PointerEvent' in window;
    if (hasPointer) {
      el.addEventListener('pointerdown', onDown);
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
    }
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('keydown', onKey);
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('keydown', onKey);
    };
  }, [ref]);
}
