/** The count of starting runs, the wait, the clock and the limit that a stopping instance waits with. */
export type StartsWait = Readonly<{
  /** How many runs are starting now. */
  starting: () => number;
  /** Waits `ms`. */
  wait?: (ms: number) => Promise<unknown>;
  now?: () => number;
  limitMs?: number;
}>;
