// v1.12.x (Gabe t267u, 18 Nov 2026 5:16 PM HST): "there should be something that you can press to just give immediate
// feedback on the app from within the app." Needs the coach's personal PIN (so we know who said it). Text + an optional
// screenshot from Photos (shrunk on the iPad first). Stored on the server with the coach, time, screen and app version;
// the bot reads it with a server-only secret. Nothing is sent anywhere else.
// v1.14: "App feedback" in the coach menu. Dictation (Web Speech API where the browser has it; otherwise
// "Dictation isn't available on this device" and typing), and a photo from the camera or the library. The photo is redrawn on
// a canvas (resized, and that drops EXIF, so no location data is sent). Gabe's own PIN -> the build queue; others -> review.
import { dictationErrorText, micBlockedByPolicy, MIC_POLICY_TEXT } from './dictationError';
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { captureScreen } from './screenCapture';
import { api, ApiError, NetworkError, type FeedbackInput, type FeedbackItem } from '../api';
import { APP_VERSION } from '../config';
import { randomId } from '../lib/sha256';
import { requirePersonalCoach } from '../state/personal';
import { route, showToast } from '../state/store';

export const feedbackOpen = signal(false);
/** Open the Feedback sheet (the UI builder can call this from the hamburger menu). */
export function openFeedback() {
  feedbackOpen.value = true;
}

/** v1.14: the browser's speech recognizer (Safari: webkitSpeechRecognition), or null when there is none. */
export function speechRecognizer(w: unknown = typeof window !== 'undefined' ? window : undefined): (new () => SpeechLike) | null {
  const g = w as { SpeechRecognition?: new () => SpeechLike; webkitSpeechRecognition?: new () => SpeechLike } | undefined;
  return g?.SpeechRecognition ?? g?.webkitSpeechRecognition ?? null;
}
export interface SpeechLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: unknown) => void) | null;
  start(): void;
  stop(): void;
}
export const NO_DICTATION = "Dictation isn't available on this device. Type your feedback instead.";

/**
 * Shrink a picked photo to a JPEG data URL (longest side 1200 px), small enough for the server (700 KB). Drawing it on a canvas
 * re-encodes the pixels only, so EXIF data (GPS location, camera, time) is never sent.
 */
export function shrinkImage(file: Blob, maxSide = 1200): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      let q = 0.8;
      let out = c.toDataURL('image/jpeg', q);
      while (out.length > 900_000 && q > 0.3) out = c.toDataURL('image/jpeg', (q -= 0.15));
      resolve(out);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image'));
    };
    img.src = url;
  });
}

export function FeedbackButton({ class: cls = '' }: { class?: string }) {
  return (
    <button type="button" class={`feedback-btn ${cls}`.trim()} onClick={openFeedback} aria-label="Give app feedback">
      Feedback
    </button>
  );
}

export function FeedbackSheet() {
  const [text, setText] = useState('');
  const [kind, setKind] = useState<NonNullable<FeedbackInput['kind']>>('bug');
  const [shot, setShot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState(() => randomId('fb'));
  const [listening, setListening] = useState<SpeechLike | null>(null);
  const [mine, setMine] = useState<FeedbackItem[] | null>(null);
  const [loadingMine, setLoadingMine] = useState(false);
  const [dictNote, setDictNote] = useState<string | null>(null);
  // v1.14.27 (Gabe item 6): "Include screenshot of current screen", ON by default. The screen behind the dialog is captured
  // when App feedback opens (the dialog is left out of the picture) and shown as a small thumbnail; it is sent only if the box
  // stays ticked. A photo picked with the small link is sent instead.
  const [includeShot, setIncludeShot] = useState(true);
  const [autoShot, setAutoShot] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const isOpen = feedbackOpen.value;
  useEffect(() => {
    if (!isOpen) return;
    let live = true;
    setIncludeShot(true);
    setAutoShot(null);
    setCapturing(true);
    void captureScreen((el) => el.classList?.contains('feedback-wrap') === true)
      .then((url) => live && setAutoShot(url))
      .finally(() => live && setCapturing(false));
    return () => {
      live = false;
    };
  }, [isOpen]);
  if (!feedbackOpen.value) return null;
  // v1.14.1: the coach's own last 10 items and the app team's answers (personal PIN).
  const showMine = async () => {
    const me = await requirePersonalCoach('to see your feedback and replies');
    if (!me) return;
    setLoadingMine(true);
    try {
      setMine(await api.myFeedback(me.token));
    } catch (err) {
      showToast(err instanceof NetworkError ? 'No wifi: try again.' : 'Could not load your feedback.', 'error');
    } finally {
      setLoadingMine(false);
    }
  };
  const dictate = () => {
    if (listening) {
      listening.stop();
      return;
    }
    const Rec = speechRecognizer();
    if (!Rec) {
      setDictNote(NO_DICTATION);
      return;
    }
    if (micBlockedByPolicy()) {
      setDictNote(MIC_POLICY_TEXT);
      return;
    }
    try {
      const rec = new Rec();
      rec.lang = 'en-US';
      rec.continuous = true;
      rec.interimResults = false;
      const before = text;
      let said = '';
      rec.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) said += `${said ? ' ' : ''}${e.results[i][0].transcript.trim()}`;
        setText(`${before}${before && said ? ' ' : ''}${said}`.slice(0, 4000));
      };
      rec.onend = () => setListening(null);
      rec.onerror = (e) => {
        setListening(null);
        setDictNote(dictationErrorText(e)); // v1.14.27: the real reason (not-allowed, network, no-speech, ...)
      };
      rec.start();
      setDictNote(null);
      setListening(rec);
    } catch {
      setDictNote(NO_DICTATION);
    }
  };
  const close = () => (feedbackOpen.value = false);
  const pick = async (e: Event) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      setShot(await shrinkImage(f));
    } catch {
      showToast('Could not read that picture.', 'error');
    }
  };
  const send = async () => {
    if (!text.trim() || busy) return;
    const me = await requirePersonalCoach('to send app feedback');
    if (!me) return;
    setBusy(true);
    try {
      listening?.stop();
      const screenshot = shot ?? (includeShot ? autoShot : null);
      const out = await api.sendFeedback({ text: text.trim(), kind, screen: route.value.name, appVersion: APP_VERSION, screenshot, requestId: reqId }, me.token);
      showToast(`Thanks ${me.coach.label.split(' ').pop()}! ${out.queue === 'build' ? 'Sent straight to the build queue.' : 'Saved for review.'}`);
      setText('');
      setShot(null);
      setAutoShot(null);
      setReqId(randomId('fb'));
      close();
    } catch (err) {
      showToast(err instanceof NetworkError ? 'No wifi: feedback not sent. Try again.' : err instanceof ApiError && err.message ? err.message : 'Feedback not sent.', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="modal-wrap scrim--dim feedback-wrap" style={{ zIndex: 90 }} onClick={close}>
      <div class="ptext feedback" role="dialog" aria-modal="true" aria-label="App feedback" onClick={(e) => e.stopPropagation()}>
        <h2>App feedback</h2>
        <p class="ptext__lede">What's wrong, or what would make the app better? It's saved with your name, this screen and v{APP_VERSION}.</p>
        <div class="chips" role="radiogroup" aria-label="Kind">
          {(
            [
              ['bug', 'Something is wrong'],
              ['idea', 'Idea'],
              ['other', 'Other'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} class={`chip ${kind === k ? 'chip--on' : ''}`} onClick={() => setKind(k)}>
              {l}
            </button>
          ))}
        </div>
        <textarea class="textarea ptext__text feedback__text" rows={5} maxLength={4000} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} aria-label="Feedback" placeholder="Tell us… (or tap Dictate and talk)" />
        <div class="feedback__dictate">
          <button type="button" class={`msg-btn ${listening ? 'msg-btn--primary' : 'msg-btn--ghost'}`} aria-pressed={!!listening} onClick={dictate}>
            {listening ? 'Stop dictation' : 'Dictate'}
          </button>
          {listening && <span class="feedback__live">Listening…</span>}
          {dictNote && <span class="feedback__note">{dictNote}</span>}
        </div>
        <div class="feedback__shot">
          {shot ? (
            <>
              <img src={shot} alt="Photo to send" />
              <span class="feedback__note">This photo is sent instead of the screenshot.</span>
              <button type="button" class="msg-btn msg-btn--ghost" onClick={() => setShot(null)}>
                Remove photo
              </button>
            </>
          ) : (
            <>
              <label class="feedback__shotcheck">
                <input type="checkbox" checked={includeShot} onChange={(e) => setIncludeShot((e.currentTarget as HTMLInputElement).checked)} />
                <span>Include screenshot of current screen</span>
              </label>
              {includeShot &&
                (capturing ? (
                  <span class="feedback__note" role="status">Taking the screenshot…</span>
                ) : autoShot ? (
                  <img class="feedback__thumb" src={autoShot} alt="Screenshot of the current screen (sent with your feedback)" />
                ) : (
                  <span class="feedback__note">No screenshot could be taken here. You can attach a photo instead.</span>
                ))}
            </>
          )}
        </div>
        {!shot && (
          <label class="feedback__photolink">
            or attach a photo instead
            <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => void pick(e)} />
          </label>
        )}
        <div class="feedback__mine">
          {mine === null ? (
            <button type="button" class="msg-btn msg-btn--ghost" disabled={loadingMine} onClick={() => void showMine()}>
              {loadingMine ? 'Loading…' : 'My feedback and replies'}
            </button>
          ) : mine.length === 0 ? (
            <p class="feedback__note">You haven't sent any feedback yet.</p>
          ) : (
            <ul class="feedback__list" aria-label="My feedback and replies">
              {mine.map((f) => (
                <li key={f.id}>
                  <div class="feedback__item">
                    <b>{new Date(f.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</b> {f.text.length > 140 ? `${f.text.slice(0, 140)}…` : f.text}
                  </div>
                  {(f.replies ?? []).length ? (
                    (f.replies ?? []).map((r, i) => (
                      <div key={i} class="feedback__reply">
                        <b>{r.by}:</b> {r.text}
                      </div>
                    ))
                  ) : (
                    <div class="feedback__noreply">No reply yet.</div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div class="ptext__actions">
          <button type="button" class="msg-btn msg-btn--ghost" onClick={close}>
            Cancel
          </button>
          <button type="button" class="msg-btn msg-btn--primary" disabled={!text.trim() || busy} onClick={() => void send()}>
            {busy ? 'Sending…' : 'Send with my PIN'}
          </button>
        </div>
      </div>
    </div>
  );
}
