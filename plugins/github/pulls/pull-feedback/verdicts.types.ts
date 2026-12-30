import type { PullFeedback } from "../../../../src/plugins/contracts/code-host.ts";

/** The review decision part of the feedback, present only when the host said what it is. */
export type ReviewDecisionFeedback = Pick<PullFeedback, "reviewDecision">;
