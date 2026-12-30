import type { unansweredRefusal } from "../../row-claim/held-row/own-pr-health-rule.ts";

/** The review-health reading of one open pull request, as the refusal rule reads it. */
export type Health = NonNullable<Parameters<typeof unansweredRefusal>[0]["openPrReview"]>;

/** A pull request as `gh pr view` serves it, with its commits listed. */
export type PullWithCommits = { commits?: object[] } & Record<string, unknown>;

/** The login of a commit's author, as the pull request's commit list serves it. */
export type CommitAuthor = { login: string };
