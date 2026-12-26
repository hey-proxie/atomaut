/** A window of whole UTC days: `since` inclusive, `until` exclusive, both midnight UTC. */
export type Week = { since: string, until: string };

/** An issue as `board-data.ts`'s `issues()` returns it. */
export type Row = { number: number, createdAt?: string, labelNames: string[] };

/** The two weeks the chairman count is read over, with the count, the rows it names, and the trend against the week before. */
export type FoundByChairmanReport = { week: Week; previousWeek: Week; count: number | null; numbers: number[]; previousCount: number | null; verdict: string; };

/** The week being counted, and the week before it. */
export type WeekPair = { current: Week; previous: Week; };

/** What a day's count can be besides a number: the ledger could not be read, or the day is before the ledger's first line. */
export type DayCount = number | "unknown" | "no baseline";

/** One UTC day of the corrections count: its date, and its count. */
export type Day = { day: string, count: DayCount };

/** The seven days of corrections, oldest first, with the day-over-day trend of the last two. */
export type DailyCorrections = { days: Day[]; verdict: string; };
