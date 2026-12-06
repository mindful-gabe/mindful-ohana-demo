// v1.14.2 (Gabe t309u): three loud microwave-style beeps (beep, beep, beep) with the Web Audio API. No sound file, no network.
// iPad Safari / Home Screen apps only allow audio after a user gesture, so the AudioContext is created and resumed on the first
// tap (installAudioUnlock) and kept for the day. iOS 17+: navigator.audioSession.type = 'playback' lets it sound even with the
// ring/silent switch on silent (older iPads follow the switch; the hardware volume still applies).
export interface AudioLike {
  currentTime: number;
  state?: string;
  destination: unknown;
  resume?: () => Promise<void> | void;
  createOscillator(): { type: string; frequency: { value: number }; connect(n: unknown): void; start(t: number): void; stop(t?: number): void };
  createGain(): { gain: { value: number; setValueAtTime?(v: number, t: number): void }; connect(n: unknown): void };
}

export const BEEP_HZ = 1800;
export const BEEP_SECONDS = 0.28;
export const BEEP_GAP_SECONDS = 0.22;

export function createBeeper(make: () => AudioLike | null = defaultContext) {
  let ctx: AudioLike | null = null;
  let live: { stop(t?: number): void }[] = [];
  return {
    get unlocked() {
      return !!ctx;
    },
    /** Call from inside a tap handler (iPad Safari's rule). Plays a silent blip so the context really starts. */
    unlock(): boolean {
      try {
        if (!ctx) ctx = make();
        if (!ctx) return false;
        void ctx.resume?.();
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        g.gain.value = 0;
        o.connect(g);
        g.connect(ctx.destination);
        o.start(ctx.currentTime);
        o.stop(ctx.currentTime + 0.01);
        return true;
      } catch {
        return false;
      }
    },
    /** Beep, beep, beep. false = audio is not unlocked yet (nobody has tapped since the app opened). */
    beep3(): boolean {
      if (!ctx) return false;
      try {
        void ctx.resume?.();
        const t0 = ctx.currentTime + 0.02;
        live = [];
        for (let i = 0; i < 3; i++) {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.type = 'square';
          o.frequency.value = BEEP_HZ;
          g.gain.value = 0.9;
          o.connect(g);
          g.connect(ctx.destination);
          const at = t0 + i * (BEEP_SECONDS + BEEP_GAP_SECONDS);
          o.start(at);
          o.stop(at + BEEP_SECONDS);
          live.push(o);
        }
        return true;
      } catch {
        return false;
      }
    },
    /** Attendance completed: cut any beep still playing. */
    stop() {
      for (const o of live) {
        try {
          o.stop();
        } catch {
          /* already stopped */
        }
      }
      live = [];
    },
  };
}
export type Beeper = ReturnType<typeof createBeeper>;

function defaultContext(): AudioLike | null {
  const w = globalThis as unknown as { AudioContext?: new () => AudioLike; webkitAudioContext?: new () => AudioLike; navigator?: { audioSession?: { type: string } } };
  const C = w.AudioContext ?? w.webkitAudioContext;
  if (!C) return null;
  try {
    if (w.navigator?.audioSession) w.navigator.audioSession.type = 'playback';
  } catch {
    /* older Safari */
  }
  return new C();
}

/** Unlock on the first tap anywhere (the coach's first tap of the day), then stop listening. */
export function installAudioUnlock(b: Beeper, target: Pick<Document, 'addEventListener' | 'removeEventListener'> | undefined = typeof document === 'undefined' ? undefined : document) {
  if (!target) return () => undefined;
  const events = ['touchend', 'pointerup', 'click', 'keydown'] as const;
  const on = () => {
    if (b.unlock()) off();
  };
  const off = () => events.forEach((e) => target.removeEventListener(e, on, true));
  events.forEach((e) => target.addEventListener(e, on, true));
  return off;
}
