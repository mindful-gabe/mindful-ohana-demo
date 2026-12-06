// v1.14.66 (Gemini review of 1.14.64): keyboard support for full-screen sheets (hardware keyboards on the iPad, screen readers).
// While a sheet is open: focus moves into it, Tab / Shift+Tab stay inside it, Escape closes it, and focus goes back to what was
// focused before it opened. Safari 12 safe (no optional chaining in the build output concerns: plain DOM calls).
import type { RefObject } from 'preact';
import { useEffect } from 'preact/hooks';

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export function focusablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true');
}

const zOf = (el: Element | null) => {
  const z = el ? Number(getComputedStyle(el).zIndex) || Number((el as HTMLElement).style?.zIndex) : 0;
  return Number.isFinite(z) ? z : 0;
};
/** true when another overlay (.modal-wrap) that isn't this sheet's own is stacked at or above it. */
export function coveredByOverlay(root: HTMLElement): boolean {
  const own = root.closest('.modal-wrap');
  const mine = zOf(own);
  return Array.from(document.querySelectorAll('.modal-wrap')).some((w) => w !== own && !w.contains(root) && !root.contains(w) && zOf(w) >= mine);
}

/** Trap focus in `ref` while `open`; `onClose` runs on Escape. */
export function useFocusTrap(ref: RefObject<HTMLElement>, open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!open) return;
    const root = ref.current;
    if (!root) return;
    const before = document.activeElement as HTMLElement | null;
    if (!root.contains(document.activeElement)) {
      const first = focusablesIn(root)[0];
      (first ?? root).focus();
    }
    const onKey = (e: KeyboardEvent) => {
      // a PIN pad or another sheet opened ON TOP owns the keyboard until it closes (its own wrapper and anything inside it don't count)
      if (coveredByOverlay(root)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const list = focusablesIn(root);
      if (!list.length) {
        e.preventDefault();
        root.focus();
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (active === first || !root.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !root.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (before && typeof before.focus === 'function' && document.contains(before)) before.focus();
    };
  }, [open]);
}
