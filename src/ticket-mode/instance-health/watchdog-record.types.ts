/** Why the watchdog restarted the instance. */
export type WatchdogReason = "no-start" | "no-fill" | "no-answer";

/** One restart: when, why, and the sentence the watchdog logged for it. */
export type WatchdogRestart = Readonly<{ at: number; reason: WatchdogReason; detail: string }>;

/** The watchdog's record of its restarts, as kept in its file. */
export type WatchdogRecord = Readonly<{
  /** Every restart the watchdog has made, counted. */
  count: number;
  /** The restarts of the last RETAINED_MS, oldest first. */
  restarts: readonly WatchdogRestart[];
  /** When `/api/health` first failed to answer in the run of failures that is still going on, or null while it answers. */
  unansweredSince: number | null;
}>;

/** What `/api/health` serves of the record, and the header and `doctor` flag: any restart in the last day. */
export type WatchdogView = Readonly<{ restartsLastHour: number; restartsLastDay: number; restartsTotal: number; last: WatchdogRestart | null;
  /** Why the record cannot be read, when it cannot: its restarts are then not counted, and the header and `doctor` say so instead of showing none. */
  unreadable?: string }>;

/** The view last read, and the clock time it was read at. */
export type WatchdogViewKept = Readonly<{ at: number; view: WatchdogView | null }>;

/** Reads the current watchdog view, or null when there is none. */
export type WatchdogViewReader = () => WatchdogView | null;

/** Gives the current time, in ms since the epoch. */
export type Clock = () => number;
