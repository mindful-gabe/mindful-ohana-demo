// Client-side photo compression before upload (compress to
// JPEG, aim under ~2 MB). Safari applies EXIF orientation when drawing.

const MAX_EDGE = 1600;
const TARGET_BYTES = 1_900_000;

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that image.'));
    };
    img.src = url;
  });
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not compress photo.'))), 'image/jpeg', quality),
  );
}

export async function compressPhoto(file: Blob): Promise<Blob> {
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not available.');
  ctx.drawImage(img, 0, 0, w, h);
  let q = 0.85;
  let blob = await toBlob(canvas, q);
  while (blob.size > TARGET_BYTES && q > 0.45) {
    q -= 0.1;
    blob = await toBlob(canvas, q);
  }
  return blob;
}
