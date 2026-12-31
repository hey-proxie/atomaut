import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { FailedHandOff, GateStop } from "./index.types.ts";
import type { RedVerdict } from "./red-gate.types.ts";
/** What one pull request was read as: its address, its review state, its feedback (null when it was not read), and the stop of the board's reruns of its cancelled runs, when it stopped. */
export type TicketlessPull = Readonly<{ url: string; state: ReviewState; feedback: PullFeedback | null; stop?: GateStop; failedHandOff?: FailedHandOff; red?: RedVerdict }>;

export /** One thing that blocks a pull request at its head: since when, and the words that say what it is. */
type Block = Readonly<{ since: number; words: string }>;

/** A blocked pull request's item: what blocks it, its own listed red checks among them or null, the board's stop or null, and since when. */
export type Listing = Readonly<{ blocks: readonly Block[]; ownRed: Block | null; stopped: Block | null; since: number }>;

export /** One review as the host's view of the pull request (`ReviewState.view.reviews`) carries it, where its body is. */
type ViewReview = Readonly<{ body?: unknown; commit: Readonly<{ oid?: unknown }> | null; submittedAt?: unknown }>;

export /** One review of a pull request's head as {@link ReviewState.reviews} lists it. */
type HeadReview = ReviewState["reviews"][number];

/** The time a pull request's failing checks were first seen at its head. */
export type PullFailedAt = { failedAt: number };
