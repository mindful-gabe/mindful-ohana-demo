// Injectable clock. Everything time-sensitive (today's date, time tracking,
// auto clock-out) reads clock.now(), so unit tests can set the time and the
// TEST-mode tools can "time travel" on a real iPad.

type NowFn = () => number;

let nowFn: NowFn = () => Date.now();
let offsetMs = 0;

export const clock = {
  now(): number {
    return nowFn() + offsetMs;
  },
};

/** Tests: replace the time source (e.g. () => fixedMs). Pass nothing to restore the real clock. */
export function setClock(fn?: NowFn) {
  nowFn = fn ?? (() => Date.now());
}

/** TEST tools: shift the clock forward/back by some minutes (in memory only; reload resets it). */
export function setClockOffsetMinutes(min: number) {
  offsetMs = Math.round(min * 60_000);
}

export function clockOffsetMinutes(): number {
  return Math.round(offsetMs / 60_000);
}
