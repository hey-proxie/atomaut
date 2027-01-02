/** What a search of one host's stored lines asks for: the lines from `sinceMs` to `untilMs` that hold `match`, of one unit when named. */
export type JournalAsk = Readonly<{ host: string; match: string; sinceMs: number; untilMs: number; unit?: string }>;

export type JournalLine = Readonly<{ time: string; unit: string; text: string }>;

/** A stretch with no line from the host, longer than a covered window allows. */
export type JournalGap = Readonly<{ from: string; to: string }>;

/** What the store holds for an ask: how many lines match, the newest of them, the host's first and last line in the window, and the stretches it has no line for. */
export type JournalRead = Readonly<{
  host: string; match: string; unit?: string; since: number; until: number;
  count: number; lines: readonly JournalLine[]; first: string; last: string; gaps: readonly JournalGap[];
}>;

/** The first and last line of the host within one ten-minute bucket. */
export type Bucket = Readonly<{ first: number; last: number }>;

/** A window in ms, with the buckets that hold the host's lines in it, oldest first. */
export type Coverage = Readonly<{ sinceMs: number; untilMs: number; buckets: readonly Bucket[] }>;

/** The hosts asked of the store at `logs` at `now`, within `readMs`. */
export type BoardLineAsk = Readonly<{ logs: string; now: number; readMs: number }>;
