import type { Answer } from "./answer.types.ts";

/**
 * What a poll needs: a read that takes the signal to drop it by, and where each answer goes. `repeat: false` makes it a one-shot read: a success schedules no
 * further read (a failure still backs off and tries again), and only `refresh` reads again.
 */
export type PollerOptions<T> = Readonly<{
  read: (signal: AbortSignal) => Promise<Answer<T>>;
  onAnswer: (answer: Answer<T>) => void;
  repeat?: boolean;
  /** The longest wait before a read, asked each time one is scheduled: the backoff after failures never goes beyond it. None by default, so the wait is `nextDelay`'s alone. */
  maxWaitMs?: () => number;
}>;

/**
 * A running poll: `refresh` reads now ("Check now", "Retry"), forgets the failures in a row so a failure it meets waits 2s, and resolves to that answer, or to the answer of the read already in flight, or to null when the read was dropped; `stop` ends the poll, dropping a read still in flight.
 */
export type Poller<T> = Readonly<{ refresh: () => Promise<Answer<T> | null>; stop: () => void }>;

/** The read a poll has in flight: the controller that drops it, and the answer it will settle to. */
export type InFlight<T> = Readonly<{ controller: AbortController; answer: Promise<Answer<T> | null> }>;

/** The options a poll run is built from: the poll's options, with `repeat` decided. */
export type PollRunOptions<T> = PollerOptions<T> & Readonly<{ repeat: boolean }>;
