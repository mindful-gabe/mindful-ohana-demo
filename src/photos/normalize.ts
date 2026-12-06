/**
 * v1.11.2 (Gabe t264u): turn an iPad camera photo into a small, upright working copy before cropping.
 * - Big photos (4032×3024) are scaled to 1600 px on the long edge first, so old iPads don't run out of canvas memory.
 * - EXIF rotation: newer Safari (iOS 13.4+) already draws photos upright; older Safari (iOS 12) draws the raw sensor
 *   pixels sideways. We test the browser once with a tiny rotated JPEG and only rotate by hand when it doesn't.
 * Works without createImageBitmap / Blob.arrayBuffer (both missing on Safari 12).
 */
import { fitWithin, orientationTransform, orientedSize, readExifOrientation, WORKING_MAX_EDGE } from './crop';

/** 2×1 JPEG tagged EXIF orientation 6. A browser that honours EXIF reports it as 1×2. */
const ORIENTATION_PROBE =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDAFA3PEY8MlBGQUZaVVBfeMiCeG5uePWvuZHI////////////////////////////////////////////////////2wBDAVVaWnhpeOuCguv/////////////////////////////////////////////////////////////////////////wAARCAABAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCKiiiszsP/2Q==';

let autoOrients: Promise<boolean> | null = null;

/** True when this browser already draws JPEGs upright from their EXIF orientation. */
export function browserAutoOrients(): Promise<boolean> {
  if (!autoOrients) {
    autoOrients = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth === 1 && img.naturalHeight === 2);
      img.onerror = () => resolve(true); // can't tell: trust the browser rather than double-rotate
      img.src = ORIENTATION_PROBE;
    });
  }
  return autoOrients;
}

function readHead(file: Blob, bytes = 128 * 1024): Promise<ArrayBuffer> {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => resolve(new ArrayBuffer(0));
    r.readAsArrayBuffer(file.slice(0, bytes));
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not open that photo. Try Retake.'));
    img.src = src;
  });
}

export interface WorkingPhoto {
  /** Upright, downscaled copy that is drawn for the preview and the saved crop. */
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  /** object URL of a JPEG of `canvas`, for the <img> preview. Revoke when done. */
  url: string;
}

/** `opts.orientation` forces the hand rotation (tests use it to check the old-Safari path in a modern browser). */
export async function prepareWorkingPhoto(file: Blob, maxEdge = WORKING_MAX_EDGE, opts: { orientation?: number } = {}): Promise<WorkingPhoto> {
  const [head, auto] = await Promise.all([readHead(file), browserAutoOrients()]);
  const orientation = opts.orientation ?? (auto ? 1 : readExifOrientation(head));
  const src = URL.createObjectURL(file);
  let img: HTMLImageElement;
  try {
    img = await loadImage(src);
  } finally {
    // the decoded image stays usable after the URL is revoked
    setTimeout(() => URL.revokeObjectURL(src), 0);
  }
  const rawW = img.naturalWidth || img.width;
  const rawH = img.naturalHeight || img.height;
  if (!rawW || !rawH) throw new Error('Could not open that photo. Try Retake.');
  const up = orientedSize(rawW, rawH, orientation);
  const out = fitWithin(up.w, up.h, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = out.w;
  canvas.height = out.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This iPad could not open the photo. Try again.');
  ctx.imageSmoothingEnabled = true;
  ctx.setTransform(...orientationTransform(orientation, out.w, out.h));
  const rotated = orientation >= 5;
  ctx.drawImage(img, 0, 0, rawW, rawH, 0, 0, rotated ? out.h : out.w, rotated ? out.w : out.h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  img.src = ''; // let old iPads drop the 12 MP decode
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('This iPad could not open the photo. Try again.'))), 'image/jpeg', 0.92),
  );
  return { canvas, width: out.w, height: out.h, url: URL.createObjectURL(blob) };
}
