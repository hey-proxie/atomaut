/**
 * The types of `trace-row-report.ts`: the inputs of the row report and its footer, and the totals of an actor.
 */
import type { IngestReport } from "../ingest/store-ingest.types.ts";
import type { CallTotals } from "../shell-commands/gh-calls.types.ts";
import type { TraceEvent } from "../store.ts";

/** The one line of GitHub detail an event of a kind is written as. */
export type GithubDetailOf = (event: TraceEvent) => string;

/** The GitHub reading a report was made from: the REST calls, the events read and the events new to the store. */
export type GithubReadCounts = { calls: number; read: number; added: number; };

/** The number asked about, and the rows and pull requests it names. */
export type NumberedRows = { number: number; rows: number[]; prs: number[]; };

/** A number, its rows and pull requests, and the stored events they are read from. */
export type NumberSubjects = NumberedRows & { events: TraceEvent[]; };

/** The subjects of a number and the time their waterfalls run to. */
export type WaterfallSubjects = NumberSubjects & { now: number; };

/** The inputs of the row report: what it covers, the transcript and GitHub readings, and the store's events. */
export type RowReportInput = NumberSubjects & { ingest?: IngestReport; github?: GithubReadCounts; held?: HeldTotals; now?: number; };

/** What the footer of the report is made from. */
export type FooterInput = { ingested?: IngestReport; held?: HeldTotals; found: TraceEvent[]; github?: GithubReadCounts; };

/** The deferral spans the store holds: how many, and when the earliest started. */
export type DeferralsHeld = { spans: number; earliest: number; };

/** What the footer says of the whole store, as totals: no event of it is kept. */
export type HeldTotals = { actorsSince: Map<string, number>; deferrals: DeferralsHeld; calls: CallTotals; };

/** The turns, priced cost and output tokens of one actor on a row. */
export type ActorTotal = { turns: number; priced: number; cost: number; output: number; };
