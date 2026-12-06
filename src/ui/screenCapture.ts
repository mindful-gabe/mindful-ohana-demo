// v1.14.27 (Gabe 22 Nov 2026, item 6): "Include screenshot of current screen" in App feedback. A DOM capture (html2canvas,
// loaded only when App feedback opens) of what is on screen behind the dialog; the dialog itself is left out. Pictures from
// other sites (student photos on Airtable's servers) are left blank by html2canvas: the canvas never reads cross-origin pixels.
// The result is a JPEG data URL under the server's 700 KB limit (longest side at most 1200 px), or null if the capture failed.

const MAX_SIDE = 1200;
const MAX_CHARS = 650_000;

/** Waits two frames (and a moment) so a menu that opened the dialog has closed before the capture. */
const settle = () =>
  new Promise<void>((resolve) => {
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (f: () => void) => setTimeout(f, 16);
    raf(() => raf(() => setTimeout(resolve, 60)));
  });

export async function captureScreen(exclude: (el: Element) => boolean): Promise<string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  try {
    await settle();
    const { default: html2canvas } = await import('html2canvas-pro');
    const w = window.innerWidth;
    const h = window.innerHeight;
    const scale = Math.min(window.devicePixelRatio || 1, MAX_SIDE / Math.max(w, h, 1));
    const canvas = await html2canvas(document.body, {
      x: window.scrollX,
      y: window.scrollY,
      width: w,
      height: h,
      windowWidth: document.documentElement.clientWidth || w,
      windowHeight: document.documentElement.clientHeight || h,
      scale,
      logging: false,
      useCORS: false,
      allowTaint: false,
      backgroundColor: '#ffffff',
      ignoreElements: (el: Element) => exclude(el),
    });
    for (const q of [0.72, 0.55, 0.4]) {
      const url = canvas.toDataURL('image/jpeg', q);
      if (url.startsWith('data:image/jpeg') && url.length <= MAX_CHARS) return url;
    }
    return null;
  } catch {
    return null;
  }
}
