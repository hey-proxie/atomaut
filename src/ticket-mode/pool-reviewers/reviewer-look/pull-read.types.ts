// @ts-check
import type { PullRead } from "../../board-view/pull-reviews/pull-review-state.types.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import type { StartAnswer } from "../reviewer-start-attempts.types.ts";

/** What a pull request read found at its head: the reviewer's state, the start made, and the dialog or claim it has. */
export type PullFound = Readonly<{ reviewing: boolean; carried: boolean; started: StartAnswer | null; unposted: string | null; tookOver: string | undefined; unclaimed: PullRead["unclaimed"]; dialog: string | null }>;

/** A head that is asked of whether it is being reviewed. */
export type ReviewingAt = Readonly<{ url: string; state: ReviewState; reviewing: boolean }>;

/** The decision a head is owed, when there is one. */
export type DecisionPart = Pick<PullRead, "decision" | "late" | "question">;

/** What a look tells the refusal clock: the start it made, and whether the head has its verdict or a live reviewer. */
export type ClockLook = Readonly<{ started: StartAnswer | null; isReviewedOrReviewing: boolean }>;
