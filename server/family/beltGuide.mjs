// Phase 11: public "How belts and stripes work" content. The text lives in content/beltGuide.mjs only.
import { BELT_GUIDE, PLACEHOLDER_MARKER } from './content/beltGuide.mjs';

const clean = (v) => String(v ?? '').slice(0, 2000);

/** Published = the file says ready AND no placeholder text is left anywhere in it (two guards, so a half-edit stays hidden). */
export function beltGuidePublished(guide = BELT_GUIDE) {
  const texts = [guide.title, guide.intro, ...(guide.sections || []).flatMap((s) => [s.title, s.body])];
  return guide.ready === true && !texts.some((t) => String(t ?? '').includes(PLACEHOLDER_MARKER)) && (guide.sections || []).length > 0;
}

/** What the public page gets. `draft` tells the page to show its Draft banner. */
export function beltGuideView(guide = BELT_GUIDE) {
  return {
    title: clean(guide.title),
    intro: clean(guide.intro),
    sections: (guide.sections || []).slice(0, 12).map((s) => ({ id: clean(s.id).slice(0, 40), title: clean(s.title), body: clean(s.body) })),
    draft: !beltGuidePublished(guide),
    marker: PLACEHOLDER_MARKER,
  };
}
