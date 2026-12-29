import type { MergedDescription, MergedFindings } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { ReplanMove } from "../board-view/moved-paths.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { PassReader } from "../pool-tracker/merged-description.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/** A merged pull request of a blocker of a queued run that the run has not learned from: its address and its blocker's key. */
export type MergedBlockerPull = { url: string; blocker: string };

/** A merged pull request of a blocker whose declaration a run has not recorded: its address, its blocker's key and how many pull requests that blocker links. */
export type UndeclaredPull = { url: string; blocker: string; pullCount: number };

/** The request to record what one merged pull request of a blocker declared: the pool's context, the queued run, the pull request and the reader. */
export type DeclarationRequest = { context: PoolContext; entry: Entry; pull: UndeclaredPull; read: PassReader<MergedDescription> };

/** The request to record what one merged pull request of a blocker found: the pool's context, the queued run, the pull request and the reader. */
export type FindingRequest = { context: PoolContext; entry: Entry; pull: MergedBlockerPull; read: PassReader<MergedFindings> };

/** What one merged pull request of a blocker found, to be kept for the run of the ticket `key`. */
export type FoundFinding = { context: PoolContext; key: string; pull: MergedBlockerPull; found: MergedFindings };

/** The request to tell a live run that its ticket changed: the pool's context, the run, the text it was briefed with and the text now. */
export type PromptChange = { context: PoolContext; entry: Entry; before: TicketRead; read: TicketRead };

/** The context of a pool whose tracker can detach a plan, so a stale plan can be written again. */
export type ReplanningContext = PoolContext & Readonly<{ source: Offering<TicketSource, "detachPlan"> }>;

/** Why a queued run's plan is written again. */
export type StaleReason = "description" | "findings" | "moved";

/** What a plan's staleness is judged by besides the ticket: the board's own Decisions entries, and the moves of the paths the plan claims. */
export type Staleness = Readonly<{ records: readonly string[]; moved: readonly ReplanMove[] }>;
