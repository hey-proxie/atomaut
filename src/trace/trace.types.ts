/**
 * The types of `trace.ts`: the commands it runs, the inputs of its readings, and the bound of an ingest run.
 */
import type { LedgerEntry, PullRequest } from "../readings/wakes-per-row.ts";
import type { countingGh } from "./github-reads/github-events.ts";
import type { IngestState } from "./ingest/ingest-state.types.ts";
import type { GithubReadCounts } from "./reports/trace-row-report.types.ts";
import type { TraceEvent, openStore } from "./store.ts";
import type { TraceIndex } from "./store/trace-index.types.ts";

/** A command of the trace, run for its effect. */
export type TraceCommand = () => unknown;

/** The reader of `gh api` answers: a call with its arguments, which returns the answer or throws. */
export type GhApiReader = (arguments_: string[]) => any;

/** The reader of the events of the store at a path. */
export type StoreEventsReader = (path: string) => TraceEvent[];

/** The rows or pull requests a number is about. */
export type RowSubjects = { rows: number[]; prs: number[]; };

/** The part of a `gh api` failure that says why it failed. */
export type GhFailure = { stderr?: string; };

/** The window and store of an ingest of one row's report. */
export type RowIngestRead = { since: number; storePath: string; rowRepo: string; };

/** The rows and pull requests of one row's report, read from GitHub into the store. */
export type RowGithubRead = { rows: number[]; prs: number[]; rowRepo: string; gh: ReturnType<typeof countingGh>; store: ReturnType<typeof openStore>; };

/** The inputs of the pull requests that close one row. */
export type PullsClosingRead = { row: number; rowRepo: string; gh: GhApiReader; };

/** The inputs of an ingest run over the transcripts, the ledgers and the logs. */
export type IngestTranscriptsRun = { root: string; codexRoot?: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; storePath: string; ghLedgers?: string[]; deferralLogs?: string[]; promptLogs?: string[]; servedLogs?: string[]; now?: number; light?: boolean; };

/** Everything an ingest run is bound by, once its defaults are set. */
export type IngestBound = Readonly<{ root: string; codexRoot: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; storePath: string; ghLedgers: string[]; deferralLogs: string[]; promptLogs: string[]; servedLogs: string[]; now: number; light: boolean; index: TraceIndex; }>;

/** The inputs of the ledgers' part of an ingest run: the bound, whether the hour has passed, the state the transcripts left, and whether this is a light run. */
export type LedgerReadRun = { bound: IngestBound; hourly: boolean; afterTranscripts: IngestState; lightRun: boolean; };

/** The inputs of reading the changed paths of the home's merged pull requests. */
export type HomeMergePathsRead = { rowRepo: string; since: number; };

/** The inputs of the weekly readings of the wakes per row. */
export type WeeklyReadRun = { starts: number[]; pulls: PullRequest[]; rowRepo: string; claims: Map<number, number>; ledger: LedgerEntry[]; cache: string; };

/** The inputs of the sources a report reads: the window, the store, the call budget and where the budget line goes. */
export type ReportSourcesRead = { since: number; storePath: string; budget: number; log: (line: string) => void; };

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
export type WakeTurn = { id: any; wakeId: string; };

/** A turn of a test, with the row, pull request and cause it is about. */
export type LeadTurn = { row: any; pr: any; cause: any; };

/** The fields a GitHub event of a test adds: its review state, its head, and its queue outcome. */
export type GithubExtra = { state?: string; headSha?: string; outcome?: string; };
