import type { Review } from "../../plugins/contracts/code-host/review.types.ts";
import type { ReviewBrief } from "../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { standoffRun } from "../pool/standoff/pool-standoff-fixture.ts";
import type { ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";

export type Run = Awaited<ReturnType<typeof standoffRun>>;

/** A decision of the planner or the worker, and when it was made. */
export type StageDecision = { stage: "planner" | "worker"; decidedAt?: number };

/** A re-review that has posted no verdict: when it started, what its brief was told had answered the review, and how its verdict is told from the one it answers. */
export type UnpostedRereview = Readonly<{
  since: number;
  answered: ReviewBrief["rereview"];
  posted: (reviews: readonly Review[]) => boolean;
  /** The verdict file the re-reviewer wrote: an older one is the first review's, which is posted already. */
  fileOf: () => Promise<string | null>;
  /**
   * Whether its verdict is not the board's to post: the door refused it, which makes the head the stand-off's, or it asks what the head's standing `needs a decision` already asks, which the door does not post twice. It reads the reviewer's
   * checkout, so it is asked only once the reviewer has ended.
   */
  handedOver: () => Promise<boolean>;
}>;

/** Where a re-review is looked for: the pool, its reviewer, and the pull request with its state. */
export type PullAtHead = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState }>;

/** One re-review: the pull request and head it is of, and when it started. */
export type Began = Readonly<{ url: string; head: string; since: number }>;
