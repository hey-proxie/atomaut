/** What GitHub's breaker says after an attempt: the failed attempts in a row, whether that many hold it open, and how long it holds each time, in ms. */
export type BreakerState = Readonly<{ failures: number; isOpen: boolean; retryMs: number }>;

/** What the lines are told by: the log they are written to, and what is not being done while GitHub is away. */
export type OutageSinks = Readonly<{ log: (line: string) => void; undone: () => readonly string[] }>;

/** The clock the writer reads, in ms since the epoch: `Date.now` when left out. */
export type OutageClock = Readonly<{ now?: () => number }>;

/** A call the breaker refused, and whether it was a write. */
export type RefusedCall = Readonly<{ isWrite: boolean }>;

/** The writer of the lines of GitHub's outages (HEY-503), silent until {@link OutageLines.start}. */
export type OutageLines = Readonly<{
  /** From now the lines are written to `sinks`. */
  start: (sinks: OutageSinks) => void;
  /** An attempt of a call to `service` ended, and its breaker is in `state`. */
  noted: (service: string, state: BreakerState) => void;
  /** The breaker of `service` refused a call, a write when `isWrite`. */
  refused: (service: string, call: RefusedCall) => void;
  /** Whether an outage of `service` whose breaker opened is going on, and its lines are written. */
  isOn: (service: string) => boolean;
  /** Whether these lines have written the end of an outage of `service` at `at` or later, in ms since the epoch. */
  isEndSaidSince: (service: string, at: number) => boolean;
  /** The error of the outage of `service` was written by another, so these lines write none. */
  errorSaid: (service: string) => void;
  /** Writes the outage's error, unless it was written. */
  sayError: () => void;
}>;

/** One outage: when its first failed attempt was, whether the breaker opened, whether the error was written and how many reads were refused. */
export type BreakerOutage = { since: number; isOpen: boolean; isErrorSaid: boolean; waited: number };
