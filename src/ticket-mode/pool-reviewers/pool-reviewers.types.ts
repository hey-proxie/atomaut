import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ApprovedPull } from "../queue/run-log.types.ts";
import type { Mend } from "../review-blocks/ask-worker.types.ts";
import type { ReviewerPort } from "../reviewer-port/reviewer-port.ts";

/** What a round answers of the reviewer's word: its `lines`, and the heads they ask about, those with requested changes (`requested`) and those with a block to mend (`mends`). */
export type ReviewerWord = { lines: string[]; requested: ApprovedPull[]; mends: Mend[] };

/** What a run says of one pull request whose verdict is not posted, when the pool tries again, and whether its review is `blocked` (HEY-275). */
export type UnpostedLine = Readonly<{ said: string; retryAt?: number; blocked: boolean }>;

/** A look that asks the reviewer's word about a pull request. */
export type WordLook = { ctx: PoolContext; reviewer: ReviewerPort; url: string; unposted: UnpostedLine[] };

/** What a reviewer said, and when to try again. */
export type SaidAndRetry = { said: string | undefined; retryAt: number | undefined };

/** An action a test awaits. */
export type AsyncAct = () => Promise<void>;

/** Puts back what a test swapped out. */
export type Undo = () => void;

/** Settings a test does not read. */
export type NoSettings = { settings: never };

/** Whether a repository's open pull requests were listed, and what follows when they were not. */
export type OpenPullsNote = Readonly<{ isListed: boolean; notDone: string }>;
