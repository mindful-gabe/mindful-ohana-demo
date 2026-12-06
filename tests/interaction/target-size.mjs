const interactive = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=radio], [role=tab], [tabindex="0"]';

export async function measureTargets(scope) {
  return scope.locator(interactive).evaluateAll((elements) => elements.flatMap((element) => {
    if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
        element.closest('[aria-disabled=true], [inert]') || element.matches(':disabled')) return [];
    const rect = element.getBoundingClientRect();
    const { left, right, top, bottom, width, height } = rect;
    // Audit fully visible controls. Offscreen and partially scrolled controls
    // are measured when a test brings their screen into the viewport.
    if (width <= 0 || height <= 0 || left < 0 || top < 0 || right > innerWidth || bottom > innerHeight) return [];
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      const box = ancestor.getBoundingClientRect();
      if ((style.overflowX !== 'visible' && (left < box.left - 1 || right > box.right + 1)) ||
          (style.overflowY !== 'visible' && (top < box.top - 1 || bottom > box.bottom + 1))) return [];
    }
    const x = (left + right) / 2;
    const y = (top + bottom) / 2;
    const ownsHit = (px, py) => {
      const hit = document.elementFromPoint(px, py);
      return !!hit && element.contains(hit);
    };
    if (!ownsHit(x, y)) return []; // Behind an open menu, sticky header or other overlay.

    // Sample along both centerlines to count actual CSS hit areas, including
    // clickable ::before/::after extensions and areas clipped by the viewport.
    function span(center, sample) {
      let start = center;
      let end = center;
      while (center - start < 23 && sample(start - 0.5)) start -= 0.5;
      while (end - center < 23 && sample(end + 0.5)) end += 0.5;
      return end - start + 0.5;
    }

    return [{
      label: (element.getAttribute('aria-label') || element.textContent?.trim() ||
        element.getAttribute('placeholder') || element.getAttribute('title') || element.tagName).replace(/\s+/g, ' '),
      box: [Math.round(width * 10) / 10, Math.round(height * 10) / 10],
      hit: [span(x, (px) => ownsHit(px, y)), span(y, (py) => ownsHit(x, py))],
    }];
  }));
}
