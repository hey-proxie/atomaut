import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import type { StaleBlock } from "../../board-view/pull-reviews/stale-block.types.ts";
import type { PoolContext } from "../../pool/pool-context.ts";
import type { CheckAnswer } from "../../pool-checks/pool-checks.types.ts";
import type { ForeignReds } from "../../pool-checks/pool-foreign-checks.types.ts";
import type { QueueAnswer } from "../../pool-merge-queue/pool-merge-queue.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { ConflictOn } from "../../queue/rounds/queue-conflict-rounds.types.ts";
import type { ApprovedPull } from "../../queue/run-log.types.ts";
import type { Mend } from "../../review-blocks/ask-worker.types.ts";
import type { UrlRead } from "../index.types.ts";
import type { EndedPull } from "./feedback-flags.types.ts";

/** What one finished run's reads are answered with: the pool, the run's read of its pull requests, the foreign reds, and the records the pass keeps for runs that move on (HEY-194). */
export type ReadRunPass = Readonly<{ context: PoolContext; scope: string | null; read: { entry: Entry; reads: { url: string; read: PullFeedback | null }[] }; foreign: ForeignReds; recorded: string[]; ended: Map<string, EndedPull> }>;

/** What one pass of the watch read that a feedback round is queued from. */
export type RoundToQueue = Readonly<{
  lines: readonly string[]; blocks: readonly StaleBlock[]; reviewer: readonly string[]; requested: readonly ApprovedPull[]; mends: readonly Mend[]; checks: CheckAnswer; removals: QueueAnswer; readable: readonly UrlRead[];
}>;

/** The key of a run and the time a round was queued for it. */
export type RoundMark = { key: string; at: number };

/** The lines and the approved pull requests a round answers, when it answers only blocks. */
export type OnlyBlocksInput = { lines: readonly string[]; answered: readonly ApprovedPull[] };

/** What a resume of a finished run reads: its readable pull requests, its checks and its queue answers. */
export type ResumeAnswers = Readonly<{ readable: readonly UrlRead[]; checks: CheckAnswer; removals: QueueAnswer }>;

/** The round a resumed run is answered with, from its checks, queue answers and the lines of its feedback. */
export type ResumeRound = Readonly<{ checks: CheckAnswer; removals: QueueAnswer; feedback: string; lines: readonly string[]; red: readonly string[]; conflictOnly: ConflictOn | undefined }>;

/** The readable pull requests and the lines a conflict-aware round is made from. */
export type ConflictAwareInput = { readable: readonly UrlRead[]; lines: readonly string[] };

/** The feedback and the conflict a stack conflict round starts with. */
export type StackConflictOptions = { feedback: string; on: ConflictOn };

/** What is marked once a feedback round is queued: the run as it was before it, and what of the pass the round answers. */
export type AnsweredRound = Pick<RoundToQueue, "lines" | "blocks" | "requested" | "mends" | "readable"> & Readonly<{ entry: Entry }>;
