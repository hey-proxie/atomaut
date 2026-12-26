import type { ApprovedPull } from "../queue/run-log.types.ts";
import type { Mend } from "../review-blocks/ask-worker.types.ts";
import type { ReviewerPort } from "../reviewer-port/reviewer-port.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import type { TakeLook } from "../outside-calls/claim-retry.types.ts";
import type { ReviewerRef } from "../reviewer-port/reviewer-port.ts";

/** What a round answers of the reviewer's word: its `lines`, and the heads they ask about, those with requested changes (`requested`) and those with a block to mend (`mends`). */
export type ReviewerWord = { lines: string[]; requested: ApprovedPull[]; mends: Mend[] };

/** What a run says of one pull request whose verdict is not posted, when the pool tries again, and whether its review is `blocked` (HEY-275). */
export type UnpostedLine = Readonly<{ said: string; retryAt?: number; blocked: boolean }>;

/** A look that asks the reviewer's word about a pull request. */
export type WordLook = { ctx: PoolContext; reviewer: ReviewerPort; url: string; unposted: UnpostedLine[] };

/** What a reviewer said, and when to try again. */
export type SaidAndRetry = { said: string | undefined; retryAt: number | undefined };

/** A look at a pull request: its reviewer, and what the look was given. */
export type PullLook = { ctx: PoolContext; reviewer: ReviewerPort; url: string; given?: Readonly<{ state?: ReviewState; early?: boolean }> };

/** What a look at a pull request reads: its state and any unposted word. */
export type PullReading = { state: ReviewState; unposted: string | null };

/** A repository's open pull requests to review in one sweep. */
export type RepositoryReview = { ctx: PoolContext; repository: string; listed: Set<string>; take: TakeLook };

/** The open pull request addresses of a repository to review in one sweep. */
export type OpenUrlsReview = { ctx: PoolContext; listed: Set<string>; urls: readonly string[]; take: TakeLook };

/** Open pull request addresses, and the way to take a look. */
export type UrlsTake = { urls: readonly string[]; take: TakeLook };

/** The pull requests listed off the board, and whether any could not be listed. */
export type OffPulls = { listed: Set<string>; unlisted: boolean };

/** The closing pull requests and the reviewer to retire. */
export type ClosingLook = { closing: Map<string, ReviewerRef>; reviewer: ReviewerPort; key: string; ref: ReviewerRef };

/** A pull request whose reviewer is retired when it closes. */
export type RetireLook = { ctx: PoolContext; reviewer: ReviewerPort; url: string };

/** An action a test awaits. */
export type AsyncAct = () => Promise<void>;

/** Puts back what a test swapped out. */
export type Undo = () => void;

/** Settings a test does not read. */
export type NoSettings = { settings: never };

/** Whether a repository's open pull requests were listed, and what follows when they were not. */
export type OpenPullsNote = Readonly<{ isListed: boolean; notDone: string }>;

/** Whether a pull request's reviewer was checked, and what asks again. */
export type ReviewerLookNote = Readonly<{ isChecked: boolean; nextLook: "watch" | "sweep" }>;
