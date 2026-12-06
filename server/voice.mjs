// Platform phase 3: the server-side half of each studio's VOICE (the words the server itself adds or asks for).
// Matches the "voice" block of src/config/gyms/<id>.studio.json. Netlify functions use this copy because they do not bundle the app’s JSON.
// Which studio a site runs: env STUDIO_ID (default mima). Unknown ids are refused at start-up.

export const STUDIO_VOICES = Object.freeze({
  mima: Object.freeze({
    name: 'Mindful Martial Arts',
    teamSignOff: '- Mindful Martial Arts team',
    teamSignature: '- Mindful Martial Arts Team',
    // v1.14.65: AI drafts sign off "Aloha, <staff> (drafted with some AI help)"; a hand-edited text
    // needs no AI note (handEditedSignatureTemplate).
    reviewedSignatureTemplate: 'Aloha, {reviewer} (drafted with some AI help)',
    handEditedSignatureTemplate: 'Aloha, {reviewer}',
    // v1.14: the absence check-in wording and its own sign-off (other texts keep the one above).
    // GDB-25 (Gabe 30 Nov 2026): "I hope to see him back on the mat soon." (was "Will we see him back on the mats next week?").
    absenceTemplate: '{greeting} {guardian}, we missed {student} in {class} {dayword}! Hope all is well. I hope to see {obj} back on the mat soon.',
    absenceSignatureTemplate: 'Aloha, {reviewer} (drafted with some AI help)',
    headCoachPersonalSignOff: '-Coach Gabe',
    headCoachName: 'Coach Gabe',
    aiDescription: 'a kids martial arts school on Maui',
    timezone: 'Pacific/Honolulu',
    lostFound: Object.freeze({
      // GDB-25 (Gabe): "Aloha <guardian first name>," + the pickup note, always (src/state/lostFound.ts adds it if missing).
      text: 'Aloha {guardian}, something was left at the studio {dayword}. Is it yours? See photos: {url}. The item is available for pickup in the storage shed outside the studio entrance. Mahalo! - Mindful Martial Arts Team',
      pickupNote: 'The item is available for pickup in the storage shed outside the studio entrance.',
      pageEmpty: 'Nothing waiting right now. Mahalo!',
      claimThanks: 'Mahalo! We got your message and will text you to arrange pick-up.',
    }),
  }),
  'sample-dojo': Object.freeze({
    name: 'Sample Dojo',
    teamSignOff: '- Sample Dojo team',
    teamSignature: '- Sample Dojo Team',
    reviewedSignatureTemplate: 'Thanks, {reviewer} (drafted with some AI help)',
    handEditedSignatureTemplate: 'Thanks, {reviewer}',
    absenceTemplate: '{greeting} {guardian}, we missed {student} in {class} {dayword}! Hope all is well. Will we see {obj} back on the mats {when}?',
    absenceSignatureTemplate: 'Thanks, {reviewer} (drafted with some AI help)',
    headCoachPersonalSignOff: '-Sensei Riley',
    headCoachName: 'Sensei Riley',
    aiDescription: 'a family karate dojo in Boulder, Colorado',
    timezone: 'America/Denver',
    lostFound: Object.freeze({
      text: 'Hello! Something was left at the dojo today. Is it yours? See photos: {url}. Thanks! - Sample Dojo Team',
      pageEmpty: 'Nothing waiting right now. Thanks!',
      claimThanks: 'Thanks! We got your message and will text you to arrange pick-up.',
    }),
  }),
});

export const DEFAULT_STUDIO_ID = 'mima';

export function studioVoice(id = DEFAULT_STUDIO_ID) {
  const v = STUDIO_VOICES[id];
  if (!v) throw new Error(`Unknown STUDIO_ID "${id}"`);
  return v;
}

const esc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tailOf = (t) => String(t).replace(/^\s*-\s*/, '');

/** The patterns the review signer needs, built from the voice (same rules as src/domain/reviewSignature.ts). */
export function signaturePatterns(v = studioVoice()) {
  return {
    teamTail: new RegExp(`\\s*-\\s*${esc(tailOf(v.teamSignOff))}\\.?\\s*$`, 'i'),
    personalHead: new RegExp(`-\\s*${esc(tailOf(v.headCoachPersonalSignOff))}\\s*$`, 'i'),
    // v1.14.62 (Gabe SOP, 23 Nov): every text ends "<Coach> (drafted with AI help)". The older reviewed-by signatures and the new
    // AI-help one are all recognised, so a text is re-signed (never doubled) when another reviewer sends it.
    oldReviewed: new RegExp(`\\s*-\\s*${esc(tailOf(v.teamSignature))} \\(message reviewed by [^)]{1,60} for accuracy\\)\\s*$`, 'i'),
    // v1.14.65: "(drafted with some AI help)"; the older "(drafted with AI help)" is still recognised (re-signed, never doubled).
    aiSigned: /\s*(?:-|Aloha,|Thanks,)\s*[^\n()]{1,60} \(drafted with (?:some )?AI help\)\s*$/i,
    oldAbsence: new RegExp(`\\s*(?:Aloha|Thanks), ${esc(tailOf(v.teamSignature))} \\(message reviewed by [^)]{1,60} for accuracy\\)\\s*$`, 'i'),
  };
}
