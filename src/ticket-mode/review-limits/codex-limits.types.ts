/** One window of the plan: how much of it is used, and when it resets (epoch ms). */
export type LimitWindow = Readonly<{ usedPercent: number; resetsAt: number }>;

/** One record of the limits: both windows, and when it was written (epoch ms). */
export type LimitReading = Readonly<{ at: number; fiveHour: LimitWindow; week: LimitWindow }>;

/** What the session files say: both windows and when they were written, or that there is no record, or why there is none that can be read. */
export type CodexLimits =
  | Readonly<{ kind: "read"; at: number; fiveHour: LimitWindow; week: LimitWindow }>
  | Readonly<{ kind: "missing" }>
  | Readonly<{ kind: "unreadable"; why: string }>;

/** The newest reading of the limits, and every reading the files' ends hold from the time asked for on. */
export type CodexHistory = Readonly<{ limits: CodexLimits; history: readonly LimitReading[] }>;

/** A record of the limits found in a session file, with the time it was written (epoch ms) and the limits as the file holds them. */
export type Seen = { at: number; limits: unknown };

/** A session file, with the time it was last written (epoch ms). */
export type Written = { path: string; writtenAt: number };

/** The newest record of the limits found so far, and every record written at or after the time asked for. */
export type Gathered = { newest: Seen | null; seen: Seen[] };

/** The limits and history read from a set of session files, before they are told as readings. */
export type GatheredReadings = { limits: CodexLimits; history: LimitReading[] };

/** One line of a session file: when the record was written, and its payload's rate limits, if it has any. */
export type SessionRecord = { timestamp?: unknown; payload?: { rate_limits?: unknown } };

/** The limits of a record, as they are read before they are checked for the plan's own limit. */
export type TaggedLimits = { limit_id?: unknown };

/** The `primary` and `secondary` windows of a record's limits, as they are read before they are checked. */
export type RawWindows = { primary?: unknown; secondary?: unknown };

/** One window of a record's limits, as it is read before it is checked: its percentage used and its reset time in seconds. */
export type RawWindow = { used_percent?: unknown; resets_at?: unknown };

/** A reading of the limits, or the reason its record cannot be read. */
export type ReadingOrUnreadable = Extract<CodexLimits, { kind: "read" | "unreadable" }>;

/** A reading of the limits that was read: both windows and when they were written. */
export type ReadLimits = Extract<CodexLimits, { kind: "read" }>;
