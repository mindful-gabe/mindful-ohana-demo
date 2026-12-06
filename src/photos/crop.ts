/** Square photo crop math and JPEG export (v1.4.5). Output is 800×800 JPEG. */

export const SQUARE_PHOTO_SIZE = 800;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;

export interface CropRect {
  x: number;
  y: number;
  size: number;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/**
 * The region of the source image that fills the square frame.
 * `zoom` is relative to the tightest "cover" scale (1 = the shorter side fills the square).
 * `panX` / `panY` are offsets in source-image pixels from the image centre.
 */
export function squareCropRect(
  imgW: number,
  imgH: number,
  zoom: number,
  panX: number,
  panY: number,
): CropRect {
  const w = Math.max(1, imgW);
  const h = Math.max(1, imgH);
  const z = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
  const size = Math.min(w, h) / z;
  const maxPanX = Math.max(0, (w - size) / 2);
  const maxPanY = Math.max(0, (h - size) / 2);
  const cx = w / 2 + clamp(panX, -maxPanX, maxPanX);
  const cy = h / 2 + clamp(panY, -maxPanY, maxPanY);
  return { x: cx - size / 2, y: cy - size / 2, size };
}

export function clampPan(imgW: number, imgH: number, zoom: number, panX: number, panY: number): { panX: number; panY: number } {
  const z = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
  const size = Math.min(imgW, imgH) / z;
  const maxPanX = Math.max(0, (imgW - size) / 2);
  const maxPanY = Math.max(0, (imgH - size) / 2);
  return { panX: clamp(panX, -maxPanX, maxPanX), panY: clamp(panY, -maxPanY, maxPanY) };
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not crop photo.'))), 'image/jpeg', quality),
  );
}

export async function renderSquareJpeg(
  img: CanvasImageSource & { naturalWidth?: number; naturalHeight?: number; width: number; height: number },
  rect: CropRect,
  outputSize = SQUARE_PHOTO_SIZE,
  quality = 0.9,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = outputSize;
  canvas.height = outputSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not available.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#111';
  ctx.fillRect(0, 0, outputSize, outputSize);
  ctx.drawImage(img, rect.x, rect.y, rect.size, rect.size, 0, 0, outputSize, outputSize);
  return toBlob(canvas, quality);
}

export function cropFileName(requestHint = 'ipad'): string {
  return `${requestHint}-square.jpg`;
}

// ---------------------------------------------------------------------------------------------------------------
// v1.11.2 (Gabe t264u, 18 Nov 2026: "The crop tool really doesn't work hardly at all"). One set of numbers drives
// both the on-screen preview and the saved JPEG, so what the coach sees in the square is exactly what is saved.
// ---------------------------------------------------------------------------------------------------------------

/** Longest edge of the working copy of a camera photo (a 4032×3024 iPad photo is scaled to 1600×1200 first). */
export const WORKING_MAX_EDGE = 1600;

/** Where to draw the photo inside a square frame of `frame` CSS px so the frame shows exactly `squareCropRect`. */
export function previewLayout(
  imgW: number,
  imgH: number,
  zoom: number,
  panX: number,
  panY: number,
  frame: number,
): { left: number; top: number; width: number; height: number; scale: number } {
  const r = squareCropRect(imgW, imgH, zoom, panX, panY);
  const scale = frame / r.size; // screen px per source px
  return { left: -r.x * scale, top: -r.y * scale, width: imgW * scale, height: imgH * scale, scale };
}

/**
 * t269u (18 Nov 2026) crop-centering fix: the preview is placed in PERCENT of the square frame, straight from
 * `squareCropRect`, so it needs no measured frame width. Before, the preview used a frame width measured once when the
 * crop opened; on the iPad the frame grows after the camera sheet closes (no resize event), so the preview showed a
 * different part of the photo than the one saved and the face ended up at the edge of the saved square.
 */
export function previewPercent(
  imgW: number,
  imgH: number,
  zoom: number,
  panX: number,
  panY: number,
): { left: number; top: number; width: number; height: number } {
  const r = squareCropRect(imgW, imgH, zoom, panX, panY);
  return { left: (-r.x / r.size) * 100, top: (-r.y / r.size) * 100, width: (imgW / r.size) * 100, height: (imgH / r.size) * 100 };
}

export interface GestureStart {
  zoom: number;
  panX: number;
  panY: number;
  /** Midpoint of the fingers, relative to the frame's top-left, in CSS px. */
  midX: number;
  midY: number;
  /** Distance between two fingers (0 for one finger). */
  dist: number;
}

/**
 * One finger drags the photo; two fingers pinch-zoom around the point between them (that point of the photo stays
 * under the fingers) and drag at the same time. Returns a clamped zoom and pan.
 */
export function applyGesture(
  imgW: number,
  imgH: number,
  frame: number,
  start: GestureStart,
  midX: number,
  midY: number,
  dist: number,
): { zoom: number; panX: number; panY: number } {
  const w = Math.max(1, imgW);
  const h = Math.max(1, imgH);
  const f = Math.max(1, frame);
  const z0 = clamp(start.zoom, MIN_ZOOM, MAX_ZOOM);
  const r0 = squareCropRect(w, h, z0, start.panX, start.panY);
  // The photo pixel under the fingers when the gesture started.
  const sx = r0.x + (start.midX / f) * r0.size;
  const sy = r0.y + (start.midY / f) * r0.size;
  const z1 = start.dist > 0 && dist > 0 ? clamp(z0 * (dist / start.dist), MIN_ZOOM, MAX_ZOOM) : z0;
  const size1 = Math.min(w, h) / z1;
  // Keep that photo pixel under the fingers' new midpoint.
  const x1 = sx - (midX / f) * size1;
  const y1 = sy - (midY / f) * size1;
  const p = clampPan(w, h, z1, x1 + size1 / 2 - w / 2, y1 + size1 / 2 - h / 2);
  return { zoom: z1, panX: p.panX || 0, panY: p.panY || 0 }; // no -0
}

/** Slider zoom: keep the centre of the frame where it is. */
export function zoomAroundCentre(imgW: number, imgH: number, panX: number, panY: number, nextZoom: number) {
  const z = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
  const p = clampPan(imgW, imgH, z, panX, panY);
  return { zoom: z, panX: p.panX, panY: p.panY };
}

/** Size to scale a w×h photo to so its longest edge is at most `maxEdge` (never scales up). */
export function fitWithin(w: number, h: number, maxEdge = WORKING_MAX_EDGE): { w: number; h: number } {
  const s = Math.min(1, maxEdge / Math.max(1, w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/** EXIF orientation (1–8) from the start of a JPEG; 1 when missing or not a JPEG. Reads only the APP1 header. */
export function readExifOrientation(buf: ArrayBuffer): number {
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return 1;
  let off = 2;
  while (off + 4 <= v.byteLength) {
    const marker = v.getUint16(off);
    if ((marker & 0xff00) !== 0xff00) return 1;
    const len = v.getUint16(off + 2);
    if (marker === 0xffe1 && off + 10 <= v.byteLength && v.getUint32(off + 4) === 0x45786966 /* Exif */) {
      const tiff = off + 10;
      if (tiff + 8 > v.byteLength) return 1;
      const little = v.getUint16(tiff) === 0x4949;
      const ifd = tiff + v.getUint32(tiff + 4, little);
      if (ifd + 2 > v.byteLength) return 1;
      const n = v.getUint16(ifd, little);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 12 > v.byteLength) return 1;
        if (v.getUint16(e, little) === 0x0112) {
          const o = v.getUint16(e + 8, little);
          return o >= 1 && o <= 8 ? o : 1;
        }
      }
      return 1;
    }
    if (marker === 0xffda) return 1; // image data started, no EXIF
    off += 2 + len;
  }
  return 1;
}

/** Orientations 5–8 swap width and height. */
export function orientedSize(w: number, h: number, orientation: number): { w: number; h: number } {
  return orientation >= 5 && orientation <= 8 ? { w: h, h: w } : { w, h };
}

/**
 * Canvas transform that draws raw (un-rotated) sensor pixels upright, for a canvas of the *oriented* size cw×ch.
 * Returns [a, b, c, d, e, f] for ctx.setTransform; draw the image at (0, 0, rawW, rawH) afterwards.
 */
export function orientationTransform(orientation: number, cw: number, ch: number): [number, number, number, number, number, number] {
  switch (orientation) {
    case 2: return [-1, 0, 0, 1, cw, 0];
    case 3: return [-1, 0, 0, -1, cw, ch];
    case 4: return [1, 0, 0, -1, 0, ch];
    case 5: return [0, 1, 1, 0, 0, 0];
    case 6: return [0, 1, -1, 0, cw, 0];
    case 7: return [0, -1, -1, 0, cw, ch];
    case 8: return [0, -1, 1, 0, 0, ch];
    default: return [1, 0, 0, 1, 0, 0];
  }
}
