/**
 * Touch-friendly iPad square crop after a photo is captured or chosen (v1.4.5).
 * v1.8.2: Retake (camera again) / Choose from library / Use photo. When the person already has a profile
 * photo the button reads "Replace photo" and says the old one is kept. Stays open until the save worked.
 *
 * v1.11.2 (Gabe t264u, 18 Nov 2026 "The crop tool really doesn't work hardly at all"), rebuilt:
 * - The square frame stays still; the coach drags the photo under it with one finger and pinch-zooms with two.
 *   The preview and the saved JPEG come from the same numbers (previewPercent / squareCropRect; t269u: the preview is in percent of the frame, so a frame that changes size can't shift it), so what is in the
 *   square is what is saved (before, the preview was offset from the saved crop).
 * - Gestures use Pointer Events where the browser has them and Touch Events otherwise (old iPads on iOS 12 have no
 *   Pointer Events, so dragging did nothing there). Native listeners with passive: false stop the page scrolling or
 *   Safari zooming the page under the fingers; gesturestart is blocked for old Safari.
 * - The photo is first scaled to 1600 px and turned upright from its EXIF rotation (src/photos/normalize.ts).
 * - Big Retake / Use photo buttons at the bottom, in thumb reach.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { addPhoto, beginPhotoCrop, localPhotos, photoCrop, rowById, showToast } from '../state/store';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  applyGesture,
  cropFileName,
  previewPercent,
  renderSquareJpeg,
  squareCropRect,
  zoomAroundCentre,
  type GestureStart,
} from '../photos/crop';
import { prepareWorkingPhoto, type WorkingPhoto } from '../photos/normalize';

interface View {
  zoom: number;
  panX: number;
  panY: number;
}

export function PhotoCrop() {
  const job = photoCrop.value;
  const frameRef = useRef<HTMLDivElement>(null);
  const [photo, setPhoto] = useState<WorkingPhoto | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [view, setViewState] = useState<View>({ zoom: 1, panX: 0, panY: 0 });
  const viewRef = useRef<View>(view);
  const photoRef = useRef<WorkingPhoto | null>(null);
  const [guide, setGuide] = useState(true);
  const [saving, setSaving] = useState(false);

  const setView = (v: View) => {
    viewRef.current = v;
    setViewState(v);
  };

  // Prepare the upright, downscaled working copy whenever a new photo arrives.
  useEffect(() => {
    if (!job) return;
    let alive = true;
    setPhoto(null);
    photoRef.current = null;
    setFailed(null);
    setSaving(false);
    setView({ zoom: 1, panX: 0, panY: 0 });
    void (async () => {
      try {
        const p = await prepareWorkingPhoto(job.file);
        if (!alive) {
          URL.revokeObjectURL(p.url);
          return;
        }
        photoRef.current = p;
        setPhoto(p);
      } catch (err) {
        if (alive) setFailed(err instanceof Error ? err.message : 'Could not open that photo. Try Retake.');
      }
    })();
    return () => {
      alive = false;
      const p = photoRef.current;
      if (p) URL.revokeObjectURL(p.url);
      photoRef.current = null;
    };
  }, [job?.url]);

  // Gestures: native listeners so preventDefault works (passive: false) on every Safari.
  useEffect(() => {
    const el = frameRef.current;
    if (!el || !job) return;
    const pts = new Map<number, { x: number; y: number }>();
    let start: GestureStart | null = null;

    const rel = () => el.getBoundingClientRect();
    const snapshot = (): { midX: number; midY: number; dist: number } => {
      const r = rel();
      const list = [...pts.values()];
      const midX = list.reduce((s, p) => s + p.x, 0) / list.length - r.left;
      const midY = list.reduce((s, p) => s + p.y, 0) / list.length - r.top;
      const dist = list.length > 1 ? Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y) : 0;
      return { midX, midY, dist };
    };
    const begin = () => {
      if (!pts.size) {
        start = null;
        return;
      }
      const v = viewRef.current;
      start = { zoom: v.zoom, panX: v.panX, panY: v.panY, ...snapshot() };
    };
    const move = () => {
      const p = photoRef.current;
      if (!start || !p || !pts.size) return;
      const s = snapshot();
      const size = el.clientWidth;
      setView(applyGesture(p.width, p.height, size, start, s.midX, s.midY, start.dist > 0 ? s.dist : 0));
    };

    const usePointer = typeof window.PointerEvent === 'function';
    const onPDown = (e: PointerEvent) => {
      e.preventDefault();
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      begin();
    };
    const onPMove = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      e.preventDefault();
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      move();
    };
    const onPUp = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return;
      begin(); // the remaining finger carries on from where the photo is now
    };
    const syncTouches = (e: TouchEvent) => {
      pts.clear();
      for (let i = 0; i < e.touches.length && i < 2; i++) {
        const t = e.touches[i];
        pts.set(t.identifier, { x: t.clientX, y: t.clientY });
      }
    };
    const onTStart = (e: TouchEvent) => {
      e.preventDefault();
      syncTouches(e);
      begin();
    };
    const onTMove = (e: TouchEvent) => {
      e.preventDefault();
      const before = [...pts.keys()].join();
      syncTouches(e);
      if ([...pts.keys()].join() !== before) begin();
      else move();
    };
    const onTEnd = (e: TouchEvent) => {
      syncTouches(e);
      begin();
    };
    const stopGesture = (e: Event) => e.preventDefault();
    const opts: AddEventListenerOptions = { passive: false };

    if (usePointer) {
      el.addEventListener('pointerdown', onPDown, opts);
      el.addEventListener('pointermove', onPMove, opts);
      el.addEventListener('pointerup', onPUp);
      el.addEventListener('pointercancel', onPUp);
      // Safari 13+ still sends touchmove for scrolling; block it inside the frame.
      el.addEventListener('touchmove', stopGesture, opts);
    } else {
      el.addEventListener('touchstart', onTStart, opts);
      el.addEventListener('touchmove', onTMove, opts);
      el.addEventListener('touchend', onTEnd);
      el.addEventListener('touchcancel', onTEnd);
    }
    el.addEventListener('gesturestart', stopGesture, opts);
    el.addEventListener('gesturechange', stopGesture, opts);
    return () => {
      el.removeEventListener('pointerdown', onPDown);
      el.removeEventListener('pointermove', onPMove);
      el.removeEventListener('pointerup', onPUp);
      el.removeEventListener('pointercancel', onPUp);
      el.removeEventListener('touchmove', stopGesture);
      el.removeEventListener('touchstart', onTStart);
      el.removeEventListener('touchmove', onTMove);
      el.removeEventListener('touchend', onTEnd);
      el.removeEventListener('touchcancel', onTEnd);
      el.removeEventListener('gesturestart', stopGesture);
      el.removeEventListener('gesturechange', stopGesture);
    };
  }, [job?.url, !!photo]);

  // While the crop is open, the page behind it must not scroll or zoom under the fingers (old Safari ignores touch-action).
  useEffect(() => {
    if (!job) return;
    const block = (e: TouchEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest && t.closest('input[type="range"]')) return; // let the zoom slider work
      if (t && t.closest && t.closest('.crop-overlay')) e.preventDefault();
    };
    const blockGesture = (e: Event) => e.preventDefault();
    document.addEventListener('touchmove', block, { passive: false });
    document.addEventListener('gesturestart', blockGesture, { passive: false });
    return () => {
      document.removeEventListener('touchmove', block);
      document.removeEventListener('gesturestart', blockGesture);
    };
  }, [!!job]);

  if (!job) return null;
  const row = rowById(job.rowId);
  const hasPhoto = !!row && (row.photos.length > 0 || (!!row.studentId && localPhotos.value.has(row.studentId)));
  const ready = !!photo && !failed;
  const pick = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f && row) beginPhotoCrop(row, f);
  };

  const setZoom = (z: number) => {
    const p = photoRef.current;
    if (!p) return;
    const v = viewRef.current;
    setView(zoomAroundCentre(p.width, p.height, v.panX, v.panY, z));
  };

  const save = async () => {
    const p = photoRef.current;
    if (!p || !row || saving) return;
    setSaving(true);
    try {
      const v = viewRef.current;
      const rect = squareCropRect(p.width, p.height, v.zoom, v.panX, v.panY);
      const blob = await renderSquareJpeg(p.canvas, rect);
      const file = new File([blob], cropFileName('ipad'), { type: 'image/jpeg' });
      const ok = await addPhoto(row, file, { alreadySquare: true });
      if (ok) {
        URL.revokeObjectURL(job.url);
        photoCrop.value = null;
      } else setSaving(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not crop that photo.', 'error');
      setSaving(false);
    }
  };

  const close = () => {
    URL.revokeObjectURL(job.url);
    photoCrop.value = null;
  };

  // t269u: percent of the frame, no measured width (see previewPercent).
  const lay = photo ? previewPercent(photo.width, photo.height, view.zoom, view.panX, view.panY) : null;
  const first = row ? row.firstName || row.studentName.split(' ')[0] : '';

  return (
    <div class="crop-overlay crop2" role="dialog" aria-modal="true" aria-label="Crop photo">
      <div class="crop-overlay__bar">
        <button type="button" class="crop-overlay__textbtn" onClick={close}>
          Cancel
        </button>
        <h1>Crop {first ? `${first}'s ` : ''}photo</h1>
        <button type="button" class={`crop-overlay__textbtn ${guide ? 'is-on' : ''}`} onClick={() => setGuide((g) => !g)}>
          {guide ? 'Hide face guide' : 'Show face guide'}
        </button>
      </div>
      <div class="crop-stage">
        <div class="crop-stage__frame" ref={frameRef} data-testid="crop-frame">
          {lay && (
            <img
              src={photo!.url}
              alt=""
              draggable={false}
              class="crop-stage__img"
              style={{ width: `${lay.width}%`, height: `${lay.height}%`, left: `${lay.left}%`, top: `${lay.top}%` }}
            />
          )}
          {!ready && <div class="crop2__status">{failed ?? 'Opening photo…'}</div>}
          {guide && ready && <div class="crop-guide" aria-hidden="true" />}
        </div>
      </div>
      <div class="crop-overlay__tools">
        <p class="crop-overlay__hint">
          Drag the photo with one finger. Pinch or use the slider to zoom.
          {hasPhoto ? ' The current photo is copied to Old photos first, so nothing is lost.' : ''}
        </p>
        <label class="crop-zoom">
          <span>Zoom</span>
          <input
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step="0.01"
            value={view.zoom}
            disabled={!ready}
            onInput={(e) => setZoom(Number((e.currentTarget as HTMLInputElement).value))}
          />
        </label>
        <div class="crop2__actions">
          <label class={`btn crop2__btn crop2__btn--ghost ${saving ? 'is-disabled' : ''}`}>
            Retake
            <input type="file" accept="image/*" capture="environment" class="sr-only" disabled={saving} onChange={pick} />
          </label>
          <label class={`btn crop2__btn crop2__btn--ghost ${saving ? 'is-disabled' : ''}`}>
            Choose from library
            <input type="file" accept="image/*" class="sr-only" disabled={saving} onChange={pick} />
          </label>
          <button type="button" class="btn crop2__btn crop2__btn--use" disabled={!ready || saving} onClick={() => void save()}>
            {saving ? 'Saving…' : hasPhoto ? 'Replace photo' : 'Use photo'}
          </button>
        </div>
      </div>
    </div>
  );
}
