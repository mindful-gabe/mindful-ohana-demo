// v1.8.1: post-trial outcome texts.
//
// For each trial who was Present, the coach picks one of four outcomes; each outcome drafts a different text in
// Coach Gabe's voice. Siblings who trialed the same day get ONE text to the parent, with one purchase link per child.
// v1.8.2: Gabe's final button labels (17 Nov, 2:30 PM HST). "They said they want to join." uses the APPROVED text
// (built from Gabe's two real texts). The other three texts are PROPOSED until Gabe approves the wording.
// Pronouns come only from Students.gender (He / She / They). Blank -> the child's name, or "their".
import type { Pronoun } from '../api/contract';
import { studio, voice } from '../config/studio';

export type TrialOutcome = 'well' | 'probably' | 'unsure' | 'another-trial';
export const TRIAL_OUTCOMES: TrialOutcome[] = ['well', 'probably', 'unsure', 'another-trial'];
/** Gabe's exact labels, in his order. */
export const OUTCOME_LABEL: Record<TrialOutcome, string> = {
  well: 'They said they want to join.',
  probably: 'They probably want to join.',
  unsure: "It's unsure if they want to join.",
  'another-trial': 'They should do another trial.',
};
/** Only the "want to join" text is approved by Gabe; the other three are PROPOSED. */
export const OUTCOME_APPROVED: Record<TrialOutcome, boolean> = { well: true, probably: false, unsure: false, 'another-trial': false };
/** v1.8.1 texts kept on an iPad used the old outcomes: "went poorly" / "different class" become "another trial". */
export function normalizeOutcome(o: string | null | undefined): TrialOutcome | null {
  if (o === 'poorly' || o === 'other-class') return 'another-trial';
  return o === 'well' || o === 'probably' || o === 'unsure' || o === 'another-trial' ? o : null;
}

export interface TrialChild {
  rowId: string;
  firstName: string;
  /** Friendly class name of the trial class ("Mon 3:10pm Mini Ninjas"). */
  classLabel: string;
  /** "ID_01"; null when unknown. */
  classCode: string | null;
  pronoun: Pronoun | null;
  outcome: TrialOutcome | null;
  /** 'another-trial' only, optional: a different class to try next (class code). */
  otherClassCode?: string | null;
}

/** One purchase link per class ID. `when` reads "Mondays at 3:10pm". Editable in Messages. */
export interface ClassLink {
  code: string;
  when: string;
  link: string;
}
// Pulled from Square Online on 17 Nov 2026 (read-only). Full table and notes:.
// Still editable on the iPad under Messages -> "Purchase links for trial texts".
// Platform phase 4: the list lives in the studio config (src/config/gyms/<id>.studio.json "store.classLinks").
export const DEFAULT_CLASS_LINKS: ClassLink[] = studio.store.classLinks;
/** A saved list keeps the coach's edits; class codes it lacks are filled from the Square defaults (v1.8.2). */
export function mergeClassLinks(saved: ClassLink[] | null | undefined, defaults: ClassLink[] = DEFAULT_CLASS_LINKS): ClassLink[] {
  const list = Array.isArray(saved) ? saved.filter((l) => l && typeof l.code === 'string') : [];
  if (!list.length) return defaults;
  const have = new Set(list.map((l) => l.code.trim().toUpperCase()));
  const merged = [...list, ...defaults.filter((d) => !have.has(d.code))];
  return merged.sort((x, y) => x.code.localeCompare(y.code, undefined, { numeric: true }));
}
export const DEFAULT_GI_LINK: string = studio.store.giLink; // platform phase 4: store.giLink

const DAYS: Record<string, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };

/** "Mon 3:10pm Mini Ninjas" -> { day: 'Monday', time: '3:10pm' }; nulls when it can't tell. */
export function classDayTime(label: string | null | undefined): { day: string | null; time: string | null } {
  const s = String(label ?? '');
  const d = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/i.exec(s);
  const t = /\b(\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/i.exec(s);
  return { day: d ? DAYS[d[1].toLowerCase()] : null, time: t ? t[1].replace(/\s+/g, '').toLowerCase() : null };
}

/** "Mondays at 3:10pm" for a class (the link list's wording wins), else the friendly label. */
export function programWhen(code: string | null | undefined, label: string | null | undefined, links: ClassLink[]): string {
  const hit = code ? links.find((l) => l.code === code) : undefined;
  if (hit?.when.trim()) return hit.when.trim();
  const { day, time } = classDayTime(label);
  if (day && time) return `${day}s at ${time}`;
  return label?.trim() || 'that class';
}

/** "our Monday 3:10pm class" (the class they tried). */
function triedClass(label: string): string {
  const { day, time } = classDayTime(label);
  return day && time ? `our ${day} ${time} class` : label ? `our ${label} class` : 'class';
}

export function linkFor(code: string | null | undefined, links: ClassLink[]): string {
  const hit = code ? links.find((l) => l.code === code) : undefined;
  return hit?.link.trim() || (code ? `[${code} link]` : '[class link]');
}

function names(list: string[]): string {
  if (list.length <= 1) return list[0] ?? '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/** Pronoun forms for one child or a group. Blank gender: the name (subject/object) and "their". */
function forms(kids: TrialChild[]) {
  if (kids.length !== 1) return { subj: 'they', obj: 'them', pos: 'their', many: true };
  const k = kids[0];
  if (k.pronoun === 'he') return { subj: 'he', obj: 'him', pos: 'his', many: false };
  if (k.pronoun === 'she') return { subj: 'she', obj: 'her', pos: 'her', many: false };
  if (k.pronoun === 'they') return { subj: 'they', obj: 'them', pos: 'their', many: false };
  return { subj: k.firstName, obj: k.firstName, pos: 'their', many: false };
}

/** "today" / "yesterday" / "on Monday", from the trial date and today (both YYYY-MM-DD, HST). */
export function whenPhrase(date: string, today: string): string {
  const a = Date.parse(`${date}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 'today';
  const diff = Math.round((b - a) / 86_400_000);
  if (diff <= 0) return 'today';
  if (diff === 1) return 'yesterday';
  return `on ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(a).getUTCDay()]}`;
}

/** No period after a link, so texting apps don't fold it into the URL. "Here's the direct link … Owen's spot in the program Mondays at 3:10pm: …. Here's the link for Clara, for …" */
function linkSentences(kids: TrialChild[], lead: string, links: ClassLink[], codeOf: (k: TrialChild) => string | null | undefined, labelOf: (k: TrialChild) => string): string {
  return kids
    .map((k, i) => {
      const code = codeOf(k);
      const when = programWhen(code, labelOf(k), links);
      const link = linkFor(code, links);
      if (i === 0) return `${lead} ${k.firstName}'s spot in the program ${when}: ${link}`;
      return `Here's the link for ${k.firstName}, for ${when}: ${link}`;
    })
    .join(' ');
}

export interface TrialTextInput {
  guardianFirst: string;
  kids: TrialChild[];
  date: string;
  today: string;
  links: ClassLink[];
  giLink: string;
}

/** Whether every child has an outcome, so a text can be drafted. */
export function trialReady(kids: TrialChild[]): boolean {
  return kids.length > 0 && kids.every((k) => !!normalizeOutcome(k.outcome));
}

/** The draft text for one guardian. Returns '' until every child has an outcome. */
export function trialOutcomeText(inp: TrialTextInput): string {
  const { kids, links } = inp;
  if (!trialReady(kids)) return '';
  const by = (o: TrialOutcome) => kids.filter((k) => normalizeOutcome(k.outcome) === o);
  const well = by('well');
  const probably = by('probably');
  const unsure = by('unsure');
  const again = by('another-trial');
  const when = whenPhrase(inp.date, inp.today);
  const parts: string[] = [`${voice().casualGreeting} ${inp.guardianFirst || 'there'}, ${voice().headCoachName} here following up personally.`];

  // 1. "They said they want to join." (APPROVED, Gabe's real texts)
  if (well.length) {
    const f = forms(well);
    const who = well.length === 2 ? `both ${names(well.map((k) => k.firstName))}` : names(well.map((k) => k.firstName));
    parts.push(`It seemed like ${who} really enjoyed ${f.pos} class${f.many ? 'es' : ''} ${when} and like you would like to enroll ${f.many ? 'them' : f.obj}.`);
    parts.push(`${linkSentences(well, "Here's the direct link to purchase and reserve", links, (k) => k.classCode, (k) => k.classLabel)}`);
  }
  // 2. "They probably want to join." (PROPOSED)
  if (probably.length) {
    const f = forms(probably);
    parts.push(`It looked like ${names(probably.map((k) => k.firstName))} really enjoyed ${f.pos} class${f.many ? 'es' : ''} ${when}, and I think ${f.subj} would love being part of our academy.`);
    parts.push(`${linkSentences(probably, "Whenever you're ready, here's the direct link to purchase and reserve", links, (k) => k.classCode, (k) => k.classLabel)}`);
  }
  // 3. "It's unsure if they want to join." (PROPOSED: the §22 "ambivalent" text)
  if (unsure.length) {
    const f = forms(unsure);
    const tried = unsure.length === 1 ? triedClass(unsure[0].classLabel) : `class ${when}`;
    parts.push(`I was really glad ${names(unsure.map((k) => k.firstName))} came to try ${tried}, and I could see ${f.many ? 'them' : f.obj} starting to settle in and enjoy it.`);
    parts.push("I also understand you may not be sure yet about signing up, and there's no pressure at all. You're welcome to come back for another trial class, or we can hop on a quick call if that would help.");
    parts.push(`${linkSentences(unsure, "Whenever you feel ready, here's the direct link to purchase and reserve", links, (k) => k.classCode, (k) => k.classLabel)}`);
  }
  // 4. "They should do another trial." (PROPOSED: offers another trial, optionally in a different class; no purchase link)
  if (again.length) {
    const who = names(again.map((k) => k.firstName));
    const tried = again.length === 1 ? triedClass(again[0].classLabel) : `class ${when}`;
    parts.push(`Thank you for bringing ${who} to try ${tried}. First classes can be a big adjustment, and I think another trial would help ${again.length === 1 ? who : 'them'} get a real feel for it.`);
    const switches = again.filter((k) => k.otherClassCode);
    if (switches.length) parts.push(`${switches.map((k) => `${kids.length > 1 ? `For ${k.firstName}, I` : 'I'}'d suggest trying ${programWhen(k.otherClassCode, null, links)} next time, which I think could be a better fit.`).join(' ')}`);
    parts.push("Just let me know which day works for you and I'll set it up.");
  }

  // The gi sentence once: for the "want to join" children; with none of those, for "probably" children ("When you enroll").
  const giKids = well.length ? well : probably;
  if (giKids.length) {
    // With siblings in the text, a lone gi child is named ("Mia's gi") so "her" can't point at the wrong child.
    const named = giKids.length === 1 && kids.length > 1;
    const f = named ? { subj: giKids[0].firstName, obj: giKids[0].firstName, pos: `${giKids[0].firstName}'s`, many: false } : forms(giKids);
    const gi = inp.giLink.trim() || '[gi link]';
    const dayOf = (k: TrialChild) => classDayTime(k.classLabel).day;
    const day = giKids.every((k) => dayOf(k) && dayOf(k) === dayOf(giKids[0])) ? ` on ${dayOf(giKids[0])}` : '';
    const lead = well.length ? 'Also, here' : 'When you enroll, here';
    parts.push(`${lead}'s the link to purchase ${f.pos} ${f.many ? 'gis (uniforms)' : 'gi (uniform)'}. We will size ${f.many ? 'them' : f.obj} in the studio${day} so there's no need to select a size when purchasing. ${gi}`);
  }

  if (well.length || probably.length) parts.push(`If there's any questions or hesitations on any front please let me know. I'm looking forward to having you join our academy! ${voice().headCoachPersonalSignOff}`);
  else if (again.length && !unsure.length) parts.push(`I'm here if you have any questions. ${voice().headCoachPersonalSignOff}`);
  else parts.push(`If there's any questions or hesitations on any front please let me know. ${voice().headCoachPersonalSignOff}`);
  return parts.join(' ');
}

/** Class codes in the text that still have no purchase link (shown as a note on the card). */
export function missingLinks(kids: TrialChild[], links: ClassLink[]): string[] {
  const codes = new Set<string>();
  for (const k of kids) {
    const o = normalizeOutcome(k.outcome);
    if (!o || o === 'another-trial') continue; // "another trial" has no purchase link
    const c = k.classCode;
    if (!(c && links.some((l) => l.code === c && l.link.trim()))) codes.add(c || 'this class');
  }
  return [...codes];
}
