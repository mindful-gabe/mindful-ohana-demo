// v1.14.27 (Gabe 22 Nov 2026, item 5): the feedback Dictate button failed in Chrome on a MacBook with only "Dictation stopped.
// Check the microphone permission". Root cause: the site's own Permissions-Policy header said microphone=() (no page may use
// the microphone), so Chrome refused speech recognition with "not-allowed" before asking anyone. The header now allows the
// microphone for this site only (server/siteHeaders.mjs). This file turns the browser's error code into the REAL reason.

/** true when the page's Permissions-Policy blocks the microphone (Chrome exposes document.permissionsPolicy / featurePolicy). */
export function micBlockedByPolicy(doc: unknown = typeof document !== 'undefined' ? document : undefined): boolean {
  const d = doc as { permissionsPolicy?: { allowsFeature?: (f: string) => boolean }; featurePolicy?: { allowsFeature?: (f: string) => boolean } } | undefined;
  const p = d?.permissionsPolicy ?? d?.featurePolicy;
  try {
    return !!p && typeof p.allowsFeature === 'function' && !p.allowsFeature('microphone');
  } catch {
    return false;
  }
}

export const MIC_POLICY_TEXT = "Dictation is blocked by this app's own settings (microphone off for the site). Type instead; this needs an app update.";

/** The Web Speech API error code ("not-allowed", "network", ...) from an error event. */
export function dictationErrorCode(e: unknown): string {
  const c = (e as { error?: unknown } | null)?.error;
  return typeof c === 'string' && c ? c : 'unknown';
}

/** What to show for a dictation error. null = nothing to show (the coach stopped it). */
export function dictationErrorText(e: unknown, doc?: unknown): string | null {
  const code = dictationErrorCode(e);
  switch (code) {
    case 'aborted':
      return null;
    case 'not-allowed':
      if (micBlockedByPolicy(doc)) return MIC_POLICY_TEXT;
      return 'The microphone is blocked for this site. In Chrome: click the icon at the left of the address bar, set Microphone to Allow, then tap Dictate again. On a Mac also check System Settings > Privacy & Security > Microphone (turn on your browser).';
    case 'service-not-allowed':
      return "This browser's speech service is off or not allowed here (Safari needs Dictation / Siri turned on; Chrome needs its online speech service). Type instead.";
    case 'audio-capture':
      return 'No microphone was found, or another app is using it. Check the microphone, then tap Dictate again.';
    case 'network':
      return 'Dictation needs the internet (the browser turns speech into text online). Check the wifi, then tap Dictate again.';
    case 'no-speech':
      return "Didn't hear anything. Tap Dictate and start speaking.";
    case 'language-not-supported':
      return "English dictation isn't available in this browser. Type instead.";
    default:
      return `Dictation stopped (${code}). Tap Dictate to try again, or type instead.`;
  }
}
