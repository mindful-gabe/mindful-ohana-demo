// v1.14.7: the App feedback dictation (Web Speech API, src/ui/FeedbackSheet.tsx) as a small hook, for the class evaluation.
import { useEffect, useRef, useState } from 'preact/hooks';
import { NO_DICTATION, speechRecognizer, type SpeechLike } from './FeedbackSheet';
import { dictationErrorText, micBlockedByPolicy, MIC_POLICY_TEXT } from './dictationError';

export function useDictation(onSaid: (said: string) => void) {
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const rec = useRef<SpeechLike | null>(null);
  const cb = useRef(onSaid);
  cb.current = onSaid;
  useEffect(() => () => rec.current?.stop(), []);
  const toggle = () => {
    if (rec.current) {
      rec.current.stop();
      return;
    }
    const Rec = speechRecognizer();
    if (!Rec) {
      setNote(NO_DICTATION.replace('your feedback', 'it'));
      return;
    }
    if (micBlockedByPolicy()) {
      setNote(MIC_POLICY_TEXT);
      return;
    }
    try {
      const r = new Rec();
      r.lang = 'en-US';
      r.continuous = true;
      r.interimResults = false;
      r.onresult = (e) => {
        let said = '';
        for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) said += `${said ? ' ' : ''}${e.results[i][0].transcript.trim()}`;
        if (said) cb.current(said);
      };
      r.onend = () => ((rec.current = null), setListening(false));
      r.onerror = (e) => {
        rec.current = null;
        setListening(false);
        setNote(dictationErrorText(e)); // v1.14.27: the real reason (not-allowed, network, no-speech, ...)
      };
      r.start();
      rec.current = r;
      setNote(null);
      setListening(true);
    } catch {
      setNote(NO_DICTATION.replace('your feedback', 'it'));
    }
  };
  return { listening, note, toggle };
}
