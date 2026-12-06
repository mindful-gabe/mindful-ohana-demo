// v1.9.0: the accountability signature, client copy for the "Will be sent as" preview.
// The SERVER (server/reviewers.mjs signReviewedText) adds the real one; tests keep the two identical.
import type { Reviewer } from '../api';
import { reEscape, studio, type StudioVoice } from '../config/studio';

/** Platform phase 3: built from the studio voice; MiMA = "- Mindful Martial Arts Team". */
export const TEAM_SIGNATURE = studio.voice.teamSignature;

/** The studio-specific patterns the signer needs (same rules as server/reviewers.mjs signaturePatterns). */
export function signaturePatterns(v: StudioVoice = studio.voice) {
  const tail = v.teamSignOff.replace(/^\s*-\s*/, '');
  const team = v.teamSignature.replace(/^\s*-\s*/, '');
  const head = v.headCoachPersonalSignOff.replace(/^\s*-\s*/, '');
  return {
    teamTail: new RegExp(`\\s*-\\s*${reEscape(tail)}\\.?\\s*$`, 'i'),
    personalHead: new RegExp(`-\\s*${reEscape(head)}\\s*$`, 'i'),
    oldReviewed: new RegExp(`\\s*-\\s*${reEscape(team)} \\(message reviewed by [^)]{1,60} for accuracy\\)\\s*$`, 'i'),
    aiSigned: /\s*(?:-|Aloha,|Thanks,)\s*[^\n()]{1,60} \(drafted with (?:some )?AI help\)\s*$/i,
    oldAbsence: new RegExp(`\\s*(?:Aloha|Thanks), ${reEscape(team)} \\(message reviewed by [^)]{1,60} for accuracy\\)\\s*$`, 'i'),
  };
}

/**
 * v1.14.66 (Gemini 1.14.65 HIGH): the name a family sees (same rule as server/reviewers.mjs signatureName): head coach "Coach Gabe";
 * a saved "Office" / "Admin" title signs with the first name only ("Renee"); everyone else their label ("Coach Milo").
 */
export function signatureName(reviewer: Pick<Reviewer, 'label' | 'head'>): string {
  if (reviewer.head) return `Coach ${reviewer.label.replace(/^Head\s+Coach\s+/i, '').replace(/^Coach\s+/i, '')}`;
  return reviewer.label.replace(/^(Office|Admin)\s+/i, '');
}

export function signReviewedText(text: string, reviewer: Pick<Reviewer, 'label' | 'head'>, v: StudioVoice = studio.voice, kind: string | null = null, handEdited = false): string {
  const t = String(text ?? '').trim();
  const label = signatureName(reviewer);
  const pat = signaturePatterns(v);
  // v1.14.65: a hand-edited text signs without the AI note.
  const tpl = handEdited && v.handEditedSignatureTemplate ? v.handEditedSignatureTemplate
    : kind === 'absence-checkin' && v.absenceSignatureTemplate ? v.absenceSignatureTemplate : v.reviewedSignatureTemplate;
  const sig = tpl.replace('{reviewer}', label);
  if (t.endsWith(sig)) return t;
  let stripped = t.replace(pat.aiSigned, '').replace(pat.oldReviewed, '').replace(pat.personalHead, '').replace(pat.teamTail, '');
  if (pat.oldAbsence) stripped = stripped.replace(pat.oldAbsence, '');
  stripped = stripped.replace(/\s*\(sent by [^)]{1,60} for [^)]{1,40}\)\s*$/i, '').trimEnd();
  return `${stripped}\n${sig}`;
}

/**
 * v1.14.65: the reply a staff member copies or opens in Quo from an Inbox draft. An AI draft (written by a
 * bot) ends "Aloha, <staff> (drafted with some AI help)"; a draft a person wrote or rewrote by hand ends "Aloha, <staff>".
 */
export function inboxReplyText(draft: string, staffName: string, aiDraft: boolean, v: StudioVoice = studio.voice): string {
  return signReviewedText(draft, { label: staffName, head: false }, v, null, !aiDraft);
}
/** A bot wrote it ("bot" or "bot:<name>"): the AI note applies. */
export const isAiAuthor = (author: string) => author === 'bot' || author.startsWith('bot:');
