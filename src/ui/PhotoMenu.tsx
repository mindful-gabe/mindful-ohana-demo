/**
 * t269u (Gabe): the camera button on the Student Details photo (Student AND Coach mode, same bottom-right spot).
 * Tapping it opens a small menu: "Crop this photo" (re-crop the current photo) or "Take a new photo" (camera or
 * library, then the crop step). Either way the server first copies the current photo to Students.old_photos.
 * v1.14: "Take new photo" / "Edit current photo". Taking a new one first says "The previous photo will
 * be saved in the student's records and won't be lost." (Continue / Cancel); Continue opens the camera straight away
 * (capture="environment"). The same menu now sits on the roster card too.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { RosterRow } from '../api/contract';
import { beginPhotoCrop, localPhotos, photoSaving, recropCurrentPhoto, unlockStudentPhoto } from '../state/store';
import { CameraIcon } from './icons';

export const KEEP_OLD_PHOTO_TEXT = "The previous photo will be saved in the student's records and won't be lost.";

/** v1.14.58: `pinFirst` (Student Mode card): the camera asks for a coach PIN before the photo menu opens. */
export function PhotoMenu({ row, name, size = 22, class: extra = '', pinFirst = false }: { row: RosterRow; name: string; size?: number; class?: string; pinFirst?: boolean }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // The photo box clips its overflow, so the menu is placed fixed on the screen next to the button.
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const toggle = async () => {
    if (open) return setOpen(false);
    // v1.14.58 (Gabe 3:11 PM): Student Mode -> coach PIN first, then the menu. The camera itself opens from the menu's own tap,
    // because iPad Safari only opens the camera straight from a tap (not after an async PIN check).
    if (pinFirst && row.studentId && !(await unlockStudentPhoto(row.studentId))) return;
    setConfirming(false);
    const r = btn.current?.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    if (r) setPos({ left: Math.max(8, Math.min(r.left, vw - 256)), top: r.bottom + 170 > vh ? Math.max(8, r.top - 168) : r.bottom + 6 }); // v1.14: room for the confirm step
    setOpen(true);
  };
  const input = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const hasPhoto = row.photos.length > 0 || (!!row.studentId && localPhotos.value.has(row.studentId));
  const busy = photoSaving.value === row.studentId;
  // v1.14: on a roster card the menu lives inside the card's stacking context; lift that card above its neighbours while
  // the menu is open, or the next card's eye button covers "Take new photo" (seen on a 390 px phone).
  useEffect(() => {
    const card = wrap.current?.closest('.card');
    if (!card) return;
    if (open) card.classList.add('card--menu-open');
    else card.classList.remove('card--menu-open');
    return () => card.classList.remove('card--menu-open');
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    // mousedown + touchstart (iPad Safari 12 has no pointer events)
    document.addEventListener('mousedown', away, true);
    document.addEventListener('touchstart', away, true);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away, true);
      document.removeEventListener('touchstart', away, true);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div class={`photo-cam-wrap ${extra}`} ref={wrap} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        ref={btn}
        class="photo-cam"
        onClick={() => void toggle()}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Photo options for ${name}`}
        title="Photo"
      >
        <CameraIcon size={size} />
      </button>
      {open && confirming && (
        <div class="photo-menu photo-menu--confirm" role="dialog" aria-label="Take new photo" style={pos ? { left: `${pos.left}px`, top: `${pos.top}px` } : undefined}>
          <p class="photo-menu__note">{KEEP_OLD_PHOTO_TEXT}</p>
          <button
            type="button"
            class="photo-menu__item photo-menu__item--go"
            onClick={() => {
              // Synchronous click so iPad Safari opens the camera.
              input.current?.click();
              setConfirming(false);
              setOpen(false);
            }}
          >
            Continue
          </button>
          <button type="button" class="photo-menu__item" onClick={() => (setConfirming(false), setOpen(false))}>
            Cancel
          </button>
        </div>
      )}
      {open && !confirming && (
        <div class="photo-menu" role="menu" aria-label="Photo" style={pos ? { left: `${pos.left}px`, top: `${pos.top}px` } : undefined}>
          <button
            type="button"
            role="menuitem"
            class="photo-menu__item"
            disabled={!hasPhoto}
            title={hasPhoto ? undefined : 'No photo yet'}
            onClick={() => {
              setOpen(false);
              void recropCurrentPhoto(row);
            }}
          >
            Edit current photo
          </button>
          <button
            type="button"
            role="menuitem"
            class="photo-menu__item"
            onClick={() => {
              if (hasPhoto) return setConfirming(true);
              // No photo yet: nothing to keep, open the camera straight away (synchronous for iPad Safari).
              input.current?.click();
              setOpen(false);
            }}
          >
            Take new photo
          </button>
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        class="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const el = e.currentTarget as HTMLInputElement;
          const f = el.files?.[0];
          el.value = '';
          if (f) beginPhotoCrop(row, f);
        }}
      />
    </div>
  );
}
