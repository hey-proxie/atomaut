/**
 * The window, the time units and the fixed answers every DORA reading is taken and printed with.
 */

/** What an unreadable source prints. Never `0`. */
export const UNKNOWN = "unknown";

/** The `code` of the error a reader throws for an npm package the registry has no document for (HTTP 404): never published, which is an answer and not a refusal. */
export const NEVER_PUBLISHED = "never-published";

/** The trailing window every metric covers, and the unit of the baseline (a11ign: 1 release in 14 days at filing). */
export const LOOKBACK_DAYS = 14;
/** Below this many releases a failure RATE is a handful of events, and the report says so beside it instead of calling it a trend. */
export const MIN_RELEASES_FOR_A_RATE = 5;
/** A release that closes a `regression` row within this long after another release marks that one as having failed. */
export const FAILURE_FOLLOW_HOURS = 24;

export const MS_PER_MINUTE = 60 * 1000;
export const MS_PER_HOUR = 60 * MS_PER_MINUTE;
export const MS_PER_DAY = 24 * MS_PER_HOUR;
export const MINUTES_PER_HOUR = 60;
export const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;
export const PERCENT = 100;
