/** One count the daily summary makes: its number, or why it could not be read. */
export type CountReading = { ok: true; count: number } | { ok: false; reason: string };

/** The five counts of the daily summary, each read or unread. */
export type SummaryCounts = { waiting: CountReading; ready: CountReading; merged: CountReading; red: CountReading; stalled: CountReading };

/** The reads the summary counts, each bound to one repository. */
export type SummaryReader = {
  issuesLabelled: (query: IssuesLabelledQuery) => Promise<{ updatedAt?: string }[]>;
  mergedPullsSince: (query: MergedPullsQuery) => Promise<unknown[]>;
  redPulls: (query: RedPullsQuery) => Promise<unknown[]>;
};

/** The rows of one label, up to a limit. */
export type IssuesLabelledQuery = { repo: string; label: string; limit?: number };

/** The pull requests merged since a time, up to a limit. */
export type MergedPullsQuery = { repo: string; sinceMs: number; limit?: number };

/** The open pull requests, up to a limit. */
export type RedPullsQuery = { repo: string; limit?: number };

/** When the daily summary is sent: the configured time, and the zone it is read in. */
export type SummarySchedule = { at: string; timezone: string; };

/** The options of `observeSummary`: the injected reader, the repository and the clock. */
export type SummaryQuery = { github: SummaryReader; repo: string; now: number; summary: SummarySchedule; };

/** What `observeSummary` reports: the events to send, and the counts that could not be read. */
export type SummaryObservation = { events: Record<string, unknown>[]; unread: string[]; };

/** The inputs of the summary event: its date, the time it was made and its counts. */
export type SummaryEventQuery = { date: string; now: number; counts: SummaryCounts; };

/** The inputs of the summary text: its date, the time its counts were read and the counts. */
export type SummaryTextQuery = { date: string; asOfMs: number; counts: SummaryCounts; };

/** The reader and the repository the counts are read for, at a time. */
export type SummaryCountsQuery = { github: SummaryReader; repo: string; nowMs: number; };

/** Reads one count's rows. */
export type CountRead<T> = () => Promise<T[]>;

/** Says whether a row counts. */
export type RowPredicate<T> = (row: T) => boolean;

/** Whether a summary is due today, and the local date it is for. */
export type SummaryDue = { due: boolean; date: string; };

/** The inputs of `summaryDue`: the time now, the configured time and the zone. */
export type SummaryDueQuery = { nowMs: number; at: string; timeZone: string; };

/** The local calendar date, and the minutes since its midnight. */
export type LocalClock = { date: string; minutes: number; };

/** Hands out 1, 2, 3 and so on, one per call. */
export type NextNumber = () => number;

/** One read the fixture answered: which read it was and the query it was asked. */
export type CallRecord = { name: string; query: AnyReadQuery; };

/** What any read of the summary is asked. */
export type AnyReadQuery = IssuesLabelledQuery | MergedPullsQuery | RedPullsQuery;

/** The reads a test replaces, by name; the rest keep their healthy answers. */
export type ReadOverrides = Partial<Record<"issuesLabelled" | "mergedPullsSince" | "redPulls", (query: IssuesLabelledQuery) => Promise<{ updatedAt?: string }[]>>>;
