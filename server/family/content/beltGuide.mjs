// "How belts and stripes work": the ONE file Coach Gabe (or Renee) edits to publish the explainer.
//
// HOW TO PUBLISH: replace every placeholder below with the real text, then set `ready: true`.
// While `ready` is false, OR any text still contains the marker "Coach Gabe to fill in", the public Verified record
// page HIDES its "How belts and stripes work" button, and the /v/belts page shows a "Draft" banner. Nothing in this
// file is a real timeline or requirement: the placeholders are deliberately empty of facts. Never guess at times.
export const PLACEHOLDER_MARKER = 'Coach Gabe to fill in';

export const BELT_GUIDE = {
  ready: false,
  title: 'How belts and stripes work',
  intro: `${PLACEHOLDER_MARKER}: one or two sentences about how belts and stripes work at Mindful Martial Arts.`,
  sections: [
    { id: 'stripes', title: 'How stripes work', body: `${PLACEHOLDER_MARKER}: typical time to a new stripe, and what earns one.` },
    { id: 'belts', title: 'How belts work', body: `${PLACEHOLDER_MARKER}: typical time to a new belt, and what a belt promotion means.` },
    { id: 'requirements', title: 'What a coach looks for', body: `${PLACEHOLDER_MARKER}: attendance, skills or other requirements, if any.` },
    { id: 'varies', title: 'Why it is different for every student', body: `${PLACEHOLDER_MARKER}: how age, class and attendance change the timing.` },
  ],
};
