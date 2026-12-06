// Platform: ONE place for everything that makes this app "Mindful Martial Arts" and
// not another studio. A second studio = a second pair of files (gyms/<id>.json + gyms/<id>.studio.json) and a server
// data map (server/studio.mjs); no code changes..
//
//   identity      name, short name, location, time zone, locale
//   voice         greeting / thanks / team sign-off / reviewed-by signature / head coach's personal sign-off
//   classNaming   how raw class codes become tab labels
//   ranks         the belt + stripe system (from gyms/<id>.json, validated by validateGymConfig)
//   branding      app name, colors, logo, icons, font
//   staff, pins, roster, time tracking   (from gyms/<id>.json)
//   data          Airtable base / table / field IDs live ONLY on the server (server/studio.mjs)
//
// MiMA's exact behavior is the default: every value below equals what the app already did (tests/platform/
// studioConfig.test.ts keeps the old hard-coded strings and this module equal).
import { GYMS, ACTIVE_GYM_ID, DEMO_STUDIO_FILES, validateGymConfig, type GymConfig, type BeltSystem } from './gymConfig';
import mimaStudio from './gyms/mima.studio.json';

export interface StudioVoice {
  /** Opens family texts: "Aloha Pat," */
  greeting: string;
  /** "Mahalo!" closings and "mahalo for ..." (lower-cased mid-sentence). */
  thanks: string;
  /** The plainer opener some templates use ("Hi Pat," in Gabe's personal trial follow-up and the make-up check). */
  casualGreeting: string;
  /** "- Mindful Martial Arts" (the short sign-off on absence texts). */
  shortSignOff: string;
  /** "- Mindful Martial Arts Team" (start of the reviewed-by signature). */
  teamSignature: string;
  /** "Coach Gabe" (his personal trial follow-ups; "(sent by Coach Milo for Coach Gabe)"). */
  headCoachName: string;
  /** For the AI rewrite prompt: "a kids martial arts school on Maui". */
  aiDescription: string;
  teamName: string;
  /** "- Mindful Martial Arts team" (the gym config's signOff). */
  teamSignOff: string;
  /** Contains "{reviewer}" ("Coach Milo"). */
  reviewedSignatureTemplate: string;
  /** v1.14: absence check-in body; slots {greeting} {guardian} {student} {class} {dayword} {obj} {when}. */
  absenceTemplate: string;
  /** v1.14: the absence check-in sign-off, contains "{reviewer}" (other texts keep reviewedSignatureTemplate). */
  absenceSignatureTemplate: string;
  /** v1.14.65: the sign-off of a text the coach rewrote by hand (no AI note): "Aloha, {reviewer}". */
  handEditedSignatureTemplate?: string;
  headCoachPersonalSignOff: string;
  headCoachPersonalNote?: string;
  style: string[];
  /** Platform phase 4: Lost & Found (the public /lost page and the one text per family). `text` contains "{url}". */
  /** GDB-25: text may use {guardian} (first name) and {dayword}; pickupNote (when set) is always in the text. */
  lostFound: { text: string; pageEmpty: string; claimThanks: string; pickupNote?: string };
}

/** Platform phase 4: trial-text purchase links and the Purchase window catalog (prices always come from Square). */
export interface StudioStore {
  classLinks: { code: string; when: string; link: string }[];
  giLink: string;
  giAdultLink: string;
  categories: { id: string; label: string; common?: boolean }[];
  items: { key: string; category: string; name: string; group?: string; squareId: string | null; pending?: boolean; priceCents?: number }[];
  priceTbdText: string;
  noPriceText: string;
  comingSoonText: string;
}

export interface StudioBranding {
  appName: string;
  appShortName: string;
  /** Big name in the top-left lockup and the lock screen. */
  wordmark: string;
  tagline: string;
  colors: { brand: string; background: string; surface: string; ink: string; logoFill: string; themeColor: string };
  font: string;
  logo: { kind: 'svg-path' | 'image' | 'monogram'; source: string; file?: string; text?: string };
  icons: Record<string, string>;
  /** Platform phase 4: the home-screen app (PWA manifest + index.html), read by vite.config.ts at build time. */
  pwa: { description: string; htmlDescription: string; backgroundColor: string; cacheIdPrefix: string };
}

export interface StudioClassNaming {
  rawExample: string;
  displayExample: string;
  codeLooksLike: string[];
  dropParts: string[];
  fallbackLabel: string;
  programs: string[];
}

export interface StudioExtras {
  studioId: string;
  location: string;
  locale: string;
  voice: Omit<StudioVoice, 'teamSignOff'>;
  staffTitles: { headCoach: string; coach: string; assistant: string };
  classNaming: StudioClassNaming;
  branding: StudioBranding;
  operations: { officeDay: string | null; officeAdmin: string | null; makeupBookingUrl: string; makeupCode: string };
  reliability: { beacon: boolean; prefetchTomorrow: boolean };
  store: StudioStore;
}

export interface StudioProfile {
  id: string;
  name: string;
  shortName: string;
  location: string;
  timezone: string;
  locale: string;
  voice: StudioVoice;
  staffTitles: StudioExtras['staffTitles'];
  classNaming: StudioClassNaming;
  ranks: BeltSystem;
  branding: StudioBranding;
  operations: StudioExtras['operations'];
  reliability: StudioExtras['reliability'];
  store: StudioStore;
  /** The full gym config (PIN policy, roster roles, time tracking, staff, dates). */
  gym: GymConfig;
}

export const STUDIO_EXTRAS: Record<string, StudioExtras> = {
  mima: mimaStudio as unknown as StudioExtras,
  ...(Object.fromEntries(Object.entries(DEMO_STUDIO_FILES).map(([id, f]) => [id, f as unknown as StudioExtras])) as Record<string, StudioExtras>),
};

export function buildStudio(gym: GymConfig, extras: StudioExtras): StudioProfile {
  return {
    id: gym.gymId,
    name: gym.name,
    shortName: gym.shortName,
    location: extras.location,
    timezone: gym.timezone,
    locale: extras.locale,
    voice: { ...extras.voice, teamSignOff: gym.signOff },
    staffTitles: extras.staffTitles,
    classNaming: extras.classNaming,
    ranks: gym.beltSystem,
    branding: extras.branding,
    operations: extras.operations,
    reliability: extras.reliability,
    store: extras.store,
    gym,
  };
}

/** Problems with a studio profile (empty = OK). Includes the gym config's own checks. */
export function validateStudio(s: StudioProfile): string[] {
  const p = validateGymConfig(s.gym).map((x) => `gym: ${x}`);
  if (s.gym.gymId !== (STUDIO_EXTRAS[s.id]?.studioId ?? s.id)) p.push('studioId does not match gymId');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: s.timezone }).format(0);
  } catch {
    p.push(`unknown time zone ${s.timezone}`);
  }
  if (!s.voice.greeting.trim()) p.push('voice.greeting is empty');
  if (!s.voice.teamSignOff.trim().startsWith('-')) p.push('voice.teamSignOff should start with "-"');
  if (!s.voice.reviewedSignatureTemplate.includes('{reviewer}')) p.push('voice.reviewedSignatureTemplate needs {reviewer}');
  if (!s.voice.reviewedSignatureTemplate.includes('(drafted with some AI help)')) p.push('voice.reviewedSignatureTemplate must carry the AI-help note (v1.14.65: "drafted with some AI help")');
  if (s.voice.handEditedSignatureTemplate && !s.voice.handEditedSignatureTemplate.includes('{reviewer}')) p.push('voice.handEditedSignatureTemplate needs {reviewer}');
  if (!s.voice.headCoachPersonalSignOff.startsWith('-')) p.push('voice.headCoachPersonalSignOff should start with "-"');
  for (const k of ['thanks', 'casualGreeting', 'shortSignOff', 'teamSignature', 'headCoachName', 'aiDescription'] as const)
    if (!String(s.voice[k] ?? '').trim()) p.push(`voice.${k} is empty`);
  if (!/^https:\/\//.test(s.operations.makeupBookingUrl ?? '')) p.push('operations.makeupBookingUrl must be an https link');
  if (!s.branding.wordmark?.trim()) p.push('branding.wordmark is empty');
  for (const [k, v] of Object.entries(s.branding.colors)) if (!/^#[0-9a-fA-F]{6}$/.test(v)) p.push(`branding.colors.${k} must be #rrggbb`);
  // Platform phase 4: Lost & Found wording, store links, home-screen app.
  if (!s.voice.lostFound?.text?.includes('{url}')) p.push('voice.lostFound.text needs {url}');
  if (!s.voice.lostFound?.pageEmpty?.trim() || !s.voice.lostFound?.claimThanks?.trim()) p.push('voice.lostFound pageEmpty / claimThanks are empty');
  if (!s.store) p.push('store is missing');
  else {
    for (const l of [...s.store.classLinks.map((x) => x.link), s.store.giLink, s.store.giAdultLink]) if (!/^https:\/\//.test(l)) p.push(`store link must be https: ${l.slice(0, 40)}`);
    const cats = new Set(s.store.categories.map((c) => c.id));
    for (const it of s.store.items) if (!cats.has(it.category)) p.push(`store.items.${it.key}: unknown category ${it.category}`);
    for (const it of s.store.items) if (!it.pending && !it.squareId && !Number.isInteger(it.priceCents)) p.push(`store.items.${it.key}: needs a squareId, a priceCents or pending: true`);
  }
  if (!s.branding.pwa?.description?.trim() || !/^[a-z0-9-]+$/.test(s.branding.pwa?.cacheIdPrefix ?? '')) p.push('branding.pwa needs description and a lower-case cacheIdPrefix');
  for (const re of s.classNaming.codeLooksLike) {
    try {
      new RegExp(re);
    } catch {
      p.push(`classNaming.codeLooksLike: bad pattern ${re}`);
    }
  }
  // No Airtable IDs in the app's config (server only).
  const text = JSON.stringify({ ...s, gym: { ...s.gym, roster: undefined } });
  if (/\b(app|tbl|fld)[A-Za-z0-9]{14}\b/.test(text)) p.push('Airtable IDs belong in server/studio.mjs, not the app config');
  return p;
}

export function studioFor(id: string): StudioProfile {
  const gym = GYMS[id];
  const extras = STUDIO_EXTRAS[id];
  if (!gym || !extras) throw new Error(`Unknown studio ${id}`);
  return buildStudio(gym, extras);
}

/** The studio this build runs (MiMA). */
export const studio: StudioProfile = studioFor(ACTIVE_GYM_ID);

// ---------- voice helpers (use these in new text templates) ----------

/** The active studio's voice (all family-text templates read this). */
export const voice = (s: StudioProfile = studio) => s.voice;
/** "mahalo" — the thanks word mid-sentence. */
export const thanksLower = (s: StudioProfile = studio) => s.voice.thanks.charAt(0).toLowerCase() + s.voice.thanks.slice(1);
/** Escape a config string for use inside a RegExp. */
export const reEscape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "Aloha Kalani," */
export const greet = (name: string, s: StudioProfile = studio) => `${s.voice.greeting} ${name}`.trim();
/** "- Mindful Martial Arts team" */
export const teamSignOff = (s: StudioProfile = studio) => s.voice.teamSignOff;
/** "Aloha, Coach Milo (drafted with some AI help)" (v1.14.65) */
export const reviewedSignature = (reviewer: string, s: StudioProfile = studio) => s.voice.reviewedSignatureTemplate.replace('{reviewer}', reviewer);

/**
 * v1.14.65: coach records keep their SAVED job title (Renee's is "Office"), but the screen
 * always says "Admin" ("Admin" everywhere, never "Office"). For display only; never written back.
 */
export const displayTitle = (title: string | null | undefined) => (/^office$/i.test(String(title ?? '').trim()) ? 'Admin' : String(title ?? ''));
/** A reviewer label shown on screen ("Office Renee" -> "Admin Renee"). */
export const displayLabel = (label: string | null | undefined) => String(label ?? '').replace(/^Office\b/i, 'Admin');
