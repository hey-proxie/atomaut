import type { PullFeedback } from "../../../../src/plugins/contracts/code-host.ts";

/** The feedback of one pull request as `feedbackOf` gives it, before its files are added. */
export type FeedbackWithoutFiles = Omit<PullFeedback, "files" | "filesComplete">;
