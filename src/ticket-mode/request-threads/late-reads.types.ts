/** The forwarded read that is watched: what it is timed as, when it arrived by `now`'s clock, and what a test gives in place of the clock and the error stream. */
export type WatchedRead = Readonly<{ name: string; since: number; now?: () => number; err?: (line: string) => void }>;

/** What of a response says how its request ended. */
export type EndingResponse = Readonly<{ once: (event: "close", listener: () => void) => unknown; writableFinished: boolean }>;
