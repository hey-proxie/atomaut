/**
 * The types of `trace.ts`: the commands it runs, the inputs of its readings, and the bound of an ingest run.
 */
import type { LedgerEntry, PullRequest } from "../readings/wakes-per-row.ts";
import type { Gh } from "./github-reads/github-events.types.ts";
import type { IngestState } from "./ingest/ingest-state.types.ts";
import type { ReportSelection } from "./reports/report-reading.types.ts";
import type { GithubReadCounts } from "./reports/trace-row-report.types.ts";
import type { TraceEvent } from "./store.ts";
import type { TraceIndex } from "./store/trace-index.types.ts";

/** A command of the trace, run for its effect. */
export type TraceCommand = () => unknown;

/** The reader of `gh api` answers: a call with its arguments, which returns the answer or throws. */
export type GhApiReader = Gh;

/** The rows or pull requests a number is about. */
export type RowSubjects = { rows: number[]; prs: number[]; };

/** A pull request the row's own timeline names, as its `cross-referenced` event carries it. */
export type ClosingIssue = { number: number; body: string | null; pull_request?: unknown; repository_url?: string; };

/** One event of a row's timeline, as far as the pull requests that close the row are read from it. */
export type CrossReference = { event?: string; source?: { issue?: ClosingIssue }; };

/** The part of a `gh api` failure that says why it failed. */
export type GhFailure = { stderr?: string; };

/** The window and store of an ingest of one row's report. */
export type RowIngestRead = { since: number; storePath: string; rowRepo: string; };

/** The inputs of the pull requests that close one row. */
export type PullsClosingRead = { row: number; rowRepo: string; gh: GhApiReader; };

/** The inputs of an ingest run over the transcripts, the ledgers and the logs. */
export type IngestTranscriptsRun = { root: string; codexRoot: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; storePath: string; ghLedgers?: string[]; deferralLogs?: string[]; promptLogs?: string[]; servedLogs?: string[]; now?: number; light?: boolean; };

/** Everything an ingest run is bound by, once its defaults are set. */
export type IngestBound = Readonly<{ root: string; codexRoot: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; storePath: string; ghLedgers: string[]; deferralLogs: string[]; promptLogs: string[]; servedLogs: string[]; now: number; light: boolean; index: TraceIndex; }>;

/** The inputs of the ledgers' part of an ingest run: the bound, whether the hour has passed, the state the transcripts left, and whether this is a light run. */
export type LedgerReadRun = { bound: IngestBound; hourly: boolean; afterTranscripts: IngestState; lightRun: boolean; };

/** The inputs of reading the changed paths of the home's merged pull requests. */
export type HomeMergePathsRead = { rowRepo: string; since: number; };

/** The inputs of the weekly readings of the wakes per row. */
export type WeeklyReadRun = { starts: number[]; pulls: PullRequest[]; rowRepo: string; claims: Map<number, number>; ledger: LedgerEntry[]; cache: string; };

/** The inputs of the sources a report reads: the window, the store, the call budget, where the budget line goes, and the events wanted. */
export type ReportSourcesRead = { since: number; storePath: string; budget: number; log: (line: string) => void; select: ReportSelection; };

/** The inputs of the ingest a report begins with: the window, the store, the repository of the rows and the cache. */
export type WindowIngestRead = { since: number; storePath: string; rowRepo: string; cache: string; now: number; };

/** The inputs of the ingest of a host's home: the window, the store and the repository of the rows. */
export type HomeIngestRead = { since: number; storePath: string; rowRepo: string; light?: boolean; };

/** The inputs of writing the swimlanes of a number: the file, its subjects, the time and the GitHub reading. */
export type SwimlanesWrite = { out: string; subjects: SubjectEvents[]; now: number; github: GithubReadCounts; };

/** One swimlane to write: where, when, and the GitHub reading it is written with. */
export type SwimlaneFile = { path: string; now: number; github: Pick<GithubReadCounts, "calls" | "added">; };

/** The title of a subject of a number, and the events it is drawn from. */
export type SubjectEvents = { title: string; found: TraceEvent[]; };

/** A turn or event of a test, known by its id. */
export type IdentifiedEvent = { id: string; };

/** A turn of a test, with the wake it is about. */
export type WakeTurn = { id: string; wakeId: string; };

/** A turn of a test, with the row, pull request and cause it is about. */
export type LeadTurn = Pick<TraceEvent, "row" | "pr" | "cause">;

/** The fields a GitHub event of a test adds: its review state, its head, and its queue outcome. */
export type GithubExtra = { state?: string; headSha?: string; outcome?: string; };
