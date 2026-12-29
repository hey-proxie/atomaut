/** The shapes of `run-clock.ts`. */
import type { Clock } from "./index.types.ts";

/** Calls a timer off. */
export type Cancel = () => void;

export type OnTime = () => void;

/** Calls `end` in `ms`, and answers what calls it off. */
export type After = (ms: number, end: OnTime) => Cancel;

/** The timer of one signal, armed while the clock goes and called off while it stands. */
export type Countdown = Readonly<{ arm: () => void; disarm: Cancel }>;

/** The one timer a test's clock has armed. */
export type MadeUpTimer = Readonly<{ ms: number; end: OnTime }>;

/** The time of a run of break-check, which stands still while the run gives way. */
export type RunClock = Readonly<{
  now: Clock;
  stop: () => void;
  go: () => void;
  /** Aborts once `now` reaches `deadline`. */
  signalAt: (deadline: number) => AbortSignal;
}>;
