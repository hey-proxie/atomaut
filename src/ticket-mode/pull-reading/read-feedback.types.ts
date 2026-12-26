import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../pool/pool-context.ts";

/** The part of the pool a feedback read uses: the code host, the accounts it ignores, and the settings. */
export type FeedbackContext = Pick<PoolContext, "codeHost" | "feedbackIgnores" | "settings">;

/** A pull request's feedback read, with the time of its newest feedback. */
export type FeedbackRead = PullFeedback & { feedbackAt: number };

/** One thing an account said or ruled on a pull request: who, and when (ms). */
export type Said = Readonly<{ author: string; at: number }>;

/** What a test reads back from the feedback of a seeded pull request: the time of the newest feedback and its authors. */
export type FilteredRead = { feedbackAt: number | null | undefined; authors: readonly string[] | undefined };
