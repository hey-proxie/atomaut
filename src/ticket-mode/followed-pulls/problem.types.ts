import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { BodyRed } from "../body-checks/body-rerun.types.ts";
import type { FollowedLook } from "./store.types.ts";

/** One look's reads of a pull request, at one head: its review `state`, its `feedback`, whether its checks that are not green wait only for its review (`isWaitingForReview`), which that review mends, and what its red checks are to its description (`body`). */
export type FollowedRead = Readonly<{ state: ReviewState; feedback: PullFeedback; isWaitingForReview: boolean; body: BodyRed }>;

/** A description's red, as its checks are named: every red except the `other` one, which says only that it is red. */
export type DescriptionRed = Exclude<BodyRed, { state: "other" }>;

/** The words of what waits on a person, and the look's found: its asked head and refusal, which say the one line of a state. */
export type StateFound = Readonly<{ words: string | null }> & Pick<FollowedLook, "asked" | "refused">;
