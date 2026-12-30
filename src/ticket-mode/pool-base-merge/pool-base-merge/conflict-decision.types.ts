// @ts-check
import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** An open pull request the host said the head of. */
export type HeadedPull = Readonly<{ url: string; read: PullFeedback & { head: string } }>;

/** What the listing of a conflict found: the files it touches (null when they could not be listed) and the commit its base was at (null when not read). */
export type Listing = Readonly<{ files?: readonly string[]; baseSha?: string }>;

/** Where the files of a conflict are listed: the clone of the pull request's repository, its number and the branch it merges into. */
export type ListingPlace = Readonly<{ clone: string; repo: string; number: string; base: string }>;

/** The listing of a real conflict's files that {@link mergeBaseInto} hands back, in a box: a promise returned from an async function would be waited for there, and the watch must not wait for the listing. */
export type ConflictListing = Readonly<{ settled: Promise<void> }>;

/** The pool, run, conflicting pull request and listing place of a decision awaiting its files. */
export type DecideAfterListingInput = { context: PoolContext; entry: Entry; pull: HeadedPull; place: ListingPlace };

/** A conflict's decision, with the listing of its files. */
export type DecideRoundInput = { ctx: PoolContext; entry: Entry; pull: HeadedPull; listing: Listing };

/** The fields of a failed command that the conflict listing reads. */
export type ExecFailure = { code?: unknown; stdout?: unknown };
