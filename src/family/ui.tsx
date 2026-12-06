import { useEffect, useRef } from 'preact/hooks';
// Small shared pieces for the family app.
import type { ComponentChildren } from 'preact';
import { gymConfig } from '../config/gymConfig';
import { BeltBar } from '../ui/BeltBar';
import { LogoMark } from '../ui/BrandMark';
import type { Child } from './api';
import { beltProgress, rankScore } from './domain';

export function Logo({ size = 40 }: { size?: number }) {
  return (
    <span class="f-logo" style={{ width: size, height: size }}>
      <LogoMark />
    </span>
  );
}

export function Avatar({ child, size = 72 }: { child: Pick<Child, 'firstName' | 'lastName' | 'photoUrl'>; size?: number }) {
  const initials = `${child.firstName.charAt(0)}${child.lastName.charAt(0)}`.toUpperCase();
  return (
    <span class="f-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}>
      {child.photoUrl ? <img src={child.photoUrl} alt="" loading="lazy" /> : <span aria-hidden="true">{initials}</span>}
    </span>
  );
}

/** Belt + the color-step track: every kids color step is 4 stripes (white belt: yellow, white, red, gray). */
export function BeltProgress({ rank, compact }: { rank: string | null; compact?: boolean }) {
  const sys = gymConfig.beltSystem;
  const p = beltProgress(rank, sys);
  if (!p) return <div class="f-belt f-belt--none">Rank coming soon</div>;
  const parsedCycle = (() => {
    const belt = sys.belts.find((b) => `${b.label} belt` === p.beltLabel);
    return p.stepsTotal > p.slots && belt?.stripeCycle ? belt.stripeCycle : [p.stripeColor];
  })();
  return (
    <div class={compact ? 'f-belt f-belt--compact' : 'f-belt'}>
      <BeltBar rank={rank} class="f-belt__bar" />
      {!compact && (
        <div class="f-steps" role="img" aria-label={`${p.stepsDone} of ${p.stepsTotal} stripes on the ${p.beltLabel}`}>
          {parsedCycle.map((color, gi) => (
            <div class="f-steps__group" key={gi}>
              {Array.from({ length: p.slots }, (_, i) => {
                const n = gi * p.slots + i + 1;
                const done = n <= p.stepsDone;
                const isNext = n === p.stepsDone + 1;
                return <span key={i} class={`f-step ${done ? 'is-done' : ''} ${isNext ? 'is-next' : ''}`} style={{ '--c': sys.stripeColors[color] ?? '#fff' } as Record<string, string>} />;
              })}
            </div>
          ))}
        </div>
      )}
      <div class="f-belt__meta">
        <strong>{p.beltLabel}</strong>
        <span>{p.next}</span>
      </div>
    </div>
  );
}

export function Sheet({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ComponentChildren; footer?: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // a11y: move focus into the sheet, close on Escape, and return focus to where it came from
    const back = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => (document.removeEventListener('keydown', onKey), back?.focus?.());
  }, []);
  return (
    <div class="f-sheet-wrap" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="f-sheet" ref={box} tabIndex={-1}>
        <div class="f-sheet__grab" aria-hidden="true" />
        <div class="f-sheet__head">
          <h2>{title}</h2>
          <button class="f-icon-btn" aria-label="Close" onClick={onClose}>
            <span aria-hidden="true">✕</span>
          </button>
        </div>
        <div class="f-sheet__body">{children}</div>
        {footer && <div class="f-sheet__foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Chip({ on, onClick, children, disabled }: { on?: boolean; onClick: () => void; children: ComponentChildren; disabled?: boolean }) {
  return (
    <button type="button" class={`f-chip ${on ? 'is-on' : ''}`} aria-pressed={!!on} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

const STATUS_LABEL: Record<string, string> = { new: 'Sent', in_review: 'Renee is on it', approved: 'Approved', declined: 'Not this time', done: 'Done', withdrawn: 'Withdrawn' };
export function StatusChip({ status }: { status: string }) {
  return <span class={`f-status f-status--${status}`}>{STATUS_LABEL[status] ?? status}</span>;
}

/** Gabe's order convention: students by rank (most senior first), then first name. */
export function sortedChildren(list: Child[]): Child[] {
  const sys = gymConfig.beltSystem;
  return [...list].sort((a, b) => rankScore(b.rank, sys) - rankScore(a.rank, sys) || a.firstName.localeCompare(b.firstName));
}
