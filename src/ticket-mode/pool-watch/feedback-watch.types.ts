import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { StaleBlock } from "../board-view/pull-reviews/stale-block.types.ts";
import type { CheckAnswer } from "../pool-checks/pool-checks.types.ts";
import type { ForeignReds } from "../pool-checks/pool-foreign-checks.types.ts";
import type { QueueAnswer } from "../pool-merge-queue/pool-merge-queue.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ApprovedPull } from "../queue/run-log.types.ts";
import type { Mend } from "../review-blocks/ask-worker.types.ts";
import type { UrlRead } from "./index.types.ts";

/** What a feedback pass reads of the finished runs before it answers them: every finished run's pull request reads, and the red checks that fail on another run's pull request too (A11-179). */
export type FeedbackReads = Readonly<{ reads: { entry: Entry; reads: { url: string; read: PullFeedback | null }[] }[]; foreign: ForeignReds }>;

/** A finished run's reads as the pass recorded them: the run as the queue holds it, its readable pull requests and the open ones. */
export type FeedbackRead = Readonly<{ entry: Entry; readable: readonly UrlRead[]; open: readonly UrlRead[] }>;

/** A finished run's reads as the pass answered its red checks: the run as the queue holds it, its readable and open pull requests, and the check answer. */
export type CheckedRun = Readonly<{ entry: Entry; readable: readonly UrlRead[]; open: readonly UrlRead[]; checks: CheckAnswer }>;

/** A finished run's reads as the pass answered its merge queue and its reviewer: the run as the queue holds it, its readable and open pull requests, and the three answers. */
export type ReviewedRun = Readonly<{ entry: Entry; readable: readonly UrlRead[]; open: readonly UrlRead[]; checks: CheckAnswer; removals: QueueAnswer; reviewer: readonly string[]; requested: readonly ApprovedPull[]; mends: readonly Mend[] }>;

/** A finished run and the stale blocks the board starts a round for in this watch (A11-352). */
export type BlocksToAsk = Readonly<{ run: ReviewedRun; blocks: readonly StaleBlock[] }>;

/** A finished run with the pull request reads of each of its open pull requests. */
export type ReadsOfRun = { entry: Entry; reads: { url: string; read: PullFeedback | null }[] };

/** The scope, the finished run and the pull request whose conflict was listed. */
export type MergeBasePullInput = { scope: string | null; entry: Entry; pull: UrlRead };

/** A merge of the base into a pull request, with the run and the pull request it settles for. */
export type MergeSettling = { scope: string | null; key: string; url: string; settled: Promise<unknown> };
