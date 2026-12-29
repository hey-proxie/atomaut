import type { ReviewerRef } from "../../plugins/contracts/reviewer.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";
import type { StallRecord } from "./record.types.ts";

/** A reviewer that shows its progress and can be told to continue, so a stall of it can be recovered. */
export type RecoverableReviewer = Offering<ReviewerPort, "progress" | "nudge">;

/** One head's look: the pool, its reviewer, the head and its `url@head`. */
export type Head = Readonly<{ ctx: PoolContext; reviewer: RecoverableReviewer; ref: ReviewerRef; key: string }>;

/** A stalled head to act on: its look, its record and what the code host says of it. */
export type Stalled = Readonly<{ head: Head; record: StallRecord; state: ReviewState }>;

/** The options of a test board: how its reviewer starts, as the test names it. */
export type BoardOptions = Readonly<{ start?: string }>;
