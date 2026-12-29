// @ts-check
import type { QueueFailureJob } from "../../plugins/contracts/code-host.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { WorkflowStanding } from "../../plugins/contracts/code-host/ci.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { BoardSignal } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.ts";

/** What the sweep reads beside the code host: the repositories the board serves (`owner/name`). A test gives its own. */
export type ReleaseReads = Readonly<{ repositories: (context: PoolContext) => Promise<readonly string[]> }>;

/** A board whose code host can read how a workflow stands. */
export type StandingContext = PoolContext & Readonly<{ codeHost: Offering<CodeHost, "readWorkflowStanding"> }>;

/** What one read takes a repository with: the board, and the signals the source held `before` the read. */
export type RepositoryRead = Readonly<{ ctx: StandingContext; before: readonly BoardSignal[] }>;

/** The repository a signal is about and the target it is written under, `owner/name:release.yml`. */
export type SignalAbout = Readonly<{ repository: string; target: string }>;

/** A release standing that the workflow's last run failed: the one standing that lists its jobs. */
export type FailedStanding = Extract<WorkflowStanding, Readonly<{ jobs: readonly QueueFailureJob[] }>>;

/** A test's log read: the log's text, none, or the error a read rejects with, and the standing the release is in. */
export type ReasonOptions = Readonly<{ log: string | null | Error; standing?: WorkflowStanding }>;
