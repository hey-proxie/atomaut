/** What one read of `/tmp` found: its count of entries, or why there is none. */
export type TemporaryRead = Readonly<{ count: number }> | Readonly<{ error: string }>;

/** One UTC day of the history. `readings` are the reads that counted, `highest` the most they counted (null when none did), `failed` the reads that could not count. */
export type TemporaryDay = Readonly<{ day: string; readings: number; highest: number | null; failed: number }>;

/** One reading of the history: when it was taken, and what it counted (null for a read that failed). */
export type Reading = Readonly<{ at: number; count: number | null }>;

/** The fields of a line of the history as they are read back, before they are checked. */
export type ReadingFields = { at?: unknown; count?: unknown };

/** A line of the history of a read that failed, as it is read back: its time and the first line of why it failed. */
export type ErrorLine = { error: string };

/** A test's stand-in for a run that writes to stderr: it is called and returns nothing. */
export type SilencedRun = () => void;
