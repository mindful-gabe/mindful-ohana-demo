// v1.7.4 (Gabe, 16 Nov 2026): "real or greyed". Anything in the Coach view / Students' View that is not
// backed by real data or a working backend is drawn in the mockup's layout but greyed out and disabled:
// reduced opacity (.is-disabled), no tap handler, aria-disabled="true", and "Coming soon" on hover / as a
// small hint. One shared wrapper so every greyed control looks and behaves the same.
import type { ComponentChildren } from 'preact';

export const COMING_SOON = 'Coming soon';

/** A greyed, disabled button. It has no onClick prop at all, so it can never do anything. */
export function DisabledButton({
  class: cls = '',
  label,
  hint = false,
  children,
}: {
  class?: string;
  /** Accessible name when the visible text is not enough. */
  label?: string;
  /** Show a small "Coming soon" line inside the button. */
  hint?: boolean;
  children?: ComponentChildren;
}) {
  return (
    <button type="button" class={`${cls} is-disabled`.trim()} disabled aria-disabled="true" tabIndex={-1} title={COMING_SOON} aria-label={label}>
      {children}
      {hint && <span class="soon">{COMING_SOON}</span>}
    </button>
  );
}

/** A greyed, disabled block (placeholder panels, cards, fields). Pointer events are off in CSS. */
export function Disabled({ class: cls = '', hint = true, label, children }: { class?: string; hint?: boolean; label?: string; children?: ComponentChildren }) {
  return (
    <div class={`${cls} is-disabled`.trim()} aria-disabled="true" title={COMING_SOON} aria-label={label}>
      {children}
      {hint && <div class="soon">{COMING_SOON}</div>}
    </div>
  );
}

/** A placeholder value: never a fake number or name. */
export function Placeholder({ text = '—' }: { text?: string }) {
  return <span class="placeholder is-disabled" aria-disabled="true">{text}</span>;
}

/**
 * v1.11.0 (Gabe, Nov 18 2026): a feature that is not ready/held keeps its tile in its normal place, greyed, not tappable,
 * with a small "Coming soon" label. It is a <button disabled> with NO onClick prop, so it can never do anything.
 * The caller decides greyed vs real from the SAME flag that enables the real tile.
 */
export function SoonTile({ class: cls = 'office-btn', label, icon, testId }: { class?: string; label: string; icon: ComponentChildren; testId?: string }) {
  return (
    <button type="button" class={`${cls} soon-tile is-disabled`.trim()} disabled aria-disabled="true" tabIndex={-1} title={`${label}: ${COMING_SOON}`} aria-label={`${label}, ${COMING_SOON}`} data-soon="1" data-testid={testId}>
      {icon}
      <span class="office-btn__label">{label}</span>
      <span class="soon-tile__soon">{COMING_SOON}</span>
    </button>
  );
}
