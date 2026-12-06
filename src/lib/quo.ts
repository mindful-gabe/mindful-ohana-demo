// Quo (formerly OpenPhone) deep links for coach calls and texts.
// Documented mobile schemes (https://support.quo.com/core-concepts/integrations/deep-linking):
//   openphone://dial?number=<url-encoded>&from=<studio line>
//   openphone://message?number=<url-encoded>&from=<studio line>
// Not yet tested on the studio iPad or from a Home Screen PWA. If Quo doesn't
// open, the app offers tel: / sms: as the fallback. The app never sends anything
// itself; Quo opens with the number filled in and the coach decides.
import { config } from '../config';
import { toE164 } from '../domain/names';

export function quoDialUrl(phone: string): string | null {
  const n = toE164(phone);
  if (!n) return null;
  const from = config.quoFrom ? `&from=${encodeURIComponent(config.quoFrom)}` : '';
  return `openphone://dial?number=${encodeURIComponent(n)}${from}`;
}

/** v1.8.3: optional prefilled text, for the Messages window's "Open in Quo". */
export function quoMessageUrl(phone: string, text?: string): string | null {
  const n = toE164(phone);
  if (!n) return null;
  const from = config.quoFrom ? `&from=${encodeURIComponent(config.quoFrom)}` : '';
  const body = text ? `&text=${encodeURIComponent(text)}` : '';
  return `openphone://message?number=${encodeURIComponent(n)}${from}${body}`;
}

export function telUrl(phone: string): string | null {
  const n = toE164(phone);
  return n ? `tel:${n}` : null;
}

export function smsUrl(phone: string): string | null {
  const n = toE164(phone);
  return n ? `sms:${n}` : null;
}

/**
 * Try a custom-scheme URL. If the page is still visible ~1.6 s later, assume the
 * app didn't open and call onFail so the UI can offer tel:/sms:.
 */
export function tryOpenScheme(url: string, onFail: () => void) {
  let left = false;
  const onHide = () => {
    if (document.visibilityState === 'hidden') left = true;
  };
  const onBlur = () => {
    left = true;
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onBlur);
  window.addEventListener('blur', onBlur);
  window.location.href = url;
  setTimeout(() => {
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', onBlur);
    window.removeEventListener('blur', onBlur);
    if (!left) onFail();
  }, 1600);
}
