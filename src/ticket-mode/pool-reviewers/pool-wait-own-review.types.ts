import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";

/** A pull request a run waits on to merge, as it stands at the head the review is owed for. */
export type OwedReview = Readonly<{ url: string; head: string }>;

/** One ask for the review of a head: when it was made, and whether it is still under way. */
export type Ask = { at: number; underWay: boolean };

/** An action a test awaits. */
export type AsyncAct = () => Promise<void>;

/** Options for the pull feedback a test serves. */
export type PullFeedbackOptions = { settled?: boolean; feedback?: Partial<PullFeedback>; until?: "merged" | "reviewed"; opened?: boolean; reviewerOn?: boolean; reviewer?: ReturnType<typeof createFakeReviewer>; holdsAsk?: boolean };

/** What a reviewer that would not start answers. */
export type Refusal = Readonly<{ refusal: string }>;

/** Puts back what a test swapped out. */
export type Restore = () => void;
