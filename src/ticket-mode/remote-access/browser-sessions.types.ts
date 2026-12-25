/** The sessions a board keeps for paired browsers: a new one for each pairing, and whether a value is one that holds. */
export type BrowserSessions = Readonly<{
  /** A new session for a browser that has just paired. */
  open: () => string;
  /** Whether `value` is a session the board opened and that has not expired. */
  holds: (value: string) => boolean;
}>;

/** The clock the sessions' expiries are read against, in milliseconds. */
export type SessionClock = () => number;

/** A saved file as it was parsed: its value, which is checked before it is read as sessions. */
export type SavedJson = Readonly<{ value: unknown }>;
