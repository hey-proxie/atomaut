// @ts-check

import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { UpdateBranchResult } from "../../plugins/contracts/code-host.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry, PullRequest } from "../queue/queue-entries-and-outcomes.ts";
import type { BaseMerge } from "../pool-settle/pool-outcome.types.ts";
import type { ConflictOn } from "../queue/queue-conflict-rounds.types.ts";

/** One open pull request and what the board read of it. */
export type OpenPull = Readonly<{ url: string; read: PullFeedback }>;

/** An open pull request the host said the head of. */
export type HeadedPull = Readonly<{ url: string; read: PullFeedback & { head: string } }>;

/** What the listing of a conflict found: the files it touches (null when they could not be listed) and the commit its base was at (null when not read). */
export type Listing = Readonly<{ files: readonly string[] | null; baseSha: string | null }>;

/** Where the files of a conflict are listed: the clone of the pull request's repository, its number and the branch it merges into. */
export type ListingPlace = Readonly<{ clone: string; repo: string; number: string; base: string }>;

/** The listing of a real conflict's files that {@link mergeBaseInto} hands back, in a box: a promise returned from an async function would be waited for there, and the watch must not wait for the listing. */
export type ConflictListing = Readonly<{ settled: Promise<void> }>;

/** What the base merge settles an update answer with: the pool `context`, the run `entry`, its pull request `pull`, the head `head`, what is already recorded of the base merge `known`, the step needed `kind` and the host's answer `result`. */
export type BaseMergeSettle = Readonly<{ ctx: PoolContext; entry: Entry; pull: OpenPull; head: string; known: BaseMerge | undefined; kind: "merging" | "behind"; result: UpdateBranchResult }>;

/** What the sweep of kept pull requests merges into their bases. */
export type KeptMergeInput = { ctx: PoolContext; key: string; latest: Entry; open: readonly OpenPull[] };

/** A kept pull request with its listings. */
export type KeptListingInput = { ctx: PoolContext; entry: Entry; pull: OpenPull; listings: Promise<void>[] };

/** The feedback and conflict a kept pull request's round is queued with. */
export type KeptRoundInput = { pulls: readonly PullRequest[]; feedback: string; now: number; on: ConflictOn };

/** What decides whether a base merge is asked of the host at all. */
export type StopBeforeAskInput = { ctx: PoolContext; entry: Entry; pull: OpenPull; kind: "merging" | "behind"; head: string; known: BaseMerge | undefined; unmoved: boolean };

/** A host's refusal of a base merge, and what is recorded of it. */
export type RefusalInput = { ctx: PoolContext; entry: Entry; url: string; head: string; known: BaseMerge | undefined; base: PullFeedback["base"]; reason: string };

/** What a base merge is remembered as, for one pull request. */
export type RememberInput = { ctx: PoolContext; entry: Entry; url: string; base: string | null; next: BaseMerge };

/** The pool, run, conflicting pull request and listing place of a decision awaiting its files. */
export type DecideAfterListingInput = { context: PoolContext; entry: Entry; pull: HeadedPull; place: ListingPlace };

/** A conflict's decision, with the listing of its files. */
export type DecideRoundInput = { ctx: PoolContext; entry: Entry; pull: HeadedPull; listing: Listing };

/** The fields of a failed command that the conflict listing reads. */
export type ExecFailure = { code?: unknown; stdout?: unknown };

/** What the board knows of a base merge, when asking whether it was tried. */
export type WasTriedInput = { known: BaseMerge | undefined; head: string; entry: Entry; url: string; now: number };

/** The pool, run, open pull requests and login a kept sweep reads with. */
export type ReadOpenKeptInput = { ctx: PoolContext; entry: Entry; pulls: readonly PullRequest[]; self: string };
