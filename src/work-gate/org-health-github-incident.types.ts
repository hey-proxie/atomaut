import type { readFileSync } from "node:fs";
import type { AuthorLedger } from "../gh/gh-author-fallback.types.ts";
import type { GithubRole, HostConfig } from "../host/host-config.ts";
import type { ReleaseRuns } from "../org-health/release-run-readings.types.ts";
import type { CanaryIo, Suppression } from "../org-health.ts";
import type { UnarmedFacts } from "./pr-orders/pr-gate-readings.ts";
import type { defaultRun } from "./reads/read-memo-and-exit.ts";
import type { GhRun } from "./index.types.ts";

/** One order held back by a GitHub incident: its subject, its session, and why it was held. */
export type HeldOrder = { subject: string; session: string; why: string; };

/** The facts the incident hold is made from: the open pull requests and the primary's required checks. */
export type IncidentFacts = { prs: any[]; required: string[] | null; };

/** The inputs of `sharedFailuresNow`'s options: the `gh` call and the clock. */
export type SharedFailuresOptions = { run?: typeof defaultRun; nowMs?: number };

/** The order to `ceo` that raises a GitHub incident once. */
export type GithubIncidentOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** One GitHub status component and its status. */
export type ComponentStatus = { name: string; status: string };

/** The inputs of the incident's prompt, by name. */
export type GithubIncidentPromptInput = { name: string; components: ComponentStatus[]; held: HeldOrder[] };

/** The facts `holdForGithubIncident` is given: the pull requests, the required checks, the `gh` call and the clock. */
export type HoldFacts = { prs: any[]; required?: string[] | null; run?: GhRun; nowMs?: number; };

/** What the incident hold keeps and what it holds. */
export type HoldResult = { orders: any[]; held: HeldOrder[] };

/** The reads a runner-start test is made with: the Actions job, the queue's runs and their jobs. */
export type RunnerStartReads = { required: string[] | null; nowMs: number; job: JobReader; ejectionRuns: RepositoryRunsReader; jobsOfRun: RepositoryJobsReader; };

/** The Actions job behind a check's details URL, or `null` when the URL is not an Actions job. */
export type JobReader = (url: unknown) => any;

/** The merge-queue runs of a repository, or `null` when they could not be read. */
export type RepositoryRunsReader = (repository: string) => any[] | null;

/** The jobs of one merge-queue run, or `null` when they could not be read. */
export type RepositoryJobsReader = (repository: string, runId: number) => any[] | null;

/** The inputs of the keep-or-hold test for one order. */
export type KeepOrderInput = {
  byRef: Map<string, { repo?: string; }>; required: string[] | null; nowMs: number; reads: Pick<RunnerStartReads, "job" | "ejectionRuns" | "jobsOfRun">; held: HeldOrder[];
};

/** The part of an order the keep-or-hold test reads. */
export type OrderNamingCheck = { cause: string; subject: string; session: string; };

/** The inputs of the queued-past-its-bound test. */
export type QueuedBoundInput = { required: string[] | null; nowMs: number; };

/** The queue reads an ejection test is made with. */
export type EjectionReads = { ejectionRuns: RepositoryRunsReader; jobsOfRun: RepositoryJobsReader; };

/** A call that is made once, and then read. */
export type ReadThunk<T> = () => T;

/** The options of `authorFallbackTimes`, by name. */
export type AuthorFallbackOptions = { host?: HostConfig; reviewerDir?: string; read?: typeof readFileSync; };

/** One `gh` ledger file, and the role whose calls it holds. */
export type LedgerFile = { home: GithubRole; path: string; };

/** The inputs of `noteLedger`, by name. */
export type LedgerNote = { home: GithubRole; path: string; read: typeof readFileSync; ledgers: AuthorLedger[]; };

/** An error that may carry a Node error code. */
export type ErrorWithCode = { code?: string };

/** Reads a file's text. */
export type FileTextReader = (path: string) => string;

/** The inputs of `machineryCanaryNow`, by name: the facts the canary is given, and the clock, directory, `gh` call and I/O. */
export type CanaryNowInput = {
  unread: string[] | null; unarmed: number[] | UnarmedFacts | null; releaseRuns: ReleaseRuns | null; suppressions?: Suppression[]; stranded?: number[]; ownerless?: number[] | null; authorFallbacks?: number[] | null; ejectedNetwork?: number[] | null;
  conflictingIdle?: number[] | null;
  verdictUndelivered?: number[] | null;
  sessionPrOutside?: number[] | null;
  boardTruthOffers?: number | null; now?: number; dir?: string; run?: typeof defaultRun; io?: CanaryIo;
};
