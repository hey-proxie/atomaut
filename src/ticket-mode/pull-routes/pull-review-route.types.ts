import type { HandReview } from "../pool-reviewers/pool-review-by-hand.types.ts";
import type { PullResolution } from "./index.types.ts";

/** The pool's start, or restart, of a pull request's reviewer. */
export type ReviewByHand = (url: string, how: ReviewHow) => Promise<HandReview>;

/** How a review is asked: whether the reviewer already on the pull request is retired first. */
export type ReviewHow = Readonly<{ restart: boolean }>;

/** What the route is given: the pool's review, absent on a board whose pool reviews nothing, and how a pull request reference is read. */
export type ReviewDependencies = Readonly<{ review?: ReviewByHand; resolve: (ref: unknown) => Promise<PullResolution> }>;

/** The state a pull request moves to while its reviewer is retired: its head, and whether its checks have settled. */
export type MovedPull = Readonly<{ head: string; settled: boolean }>;

/** How a reviewer is retired: `stalled` when it is one that has stopped making progress. */
export type RetireHow = { stalled?: true };

/** The `reviewGate` field of a pull request record's answer. */
export type ReviewGateField = { reviewGate?: string };
