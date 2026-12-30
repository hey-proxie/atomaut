import type { ReviewCommentMatcher } from "../../../../src/plugins/contracts/review-comments.types.ts";
import type { CodeHostPolicy } from "../../../../src/plugins/manifest/code-host-policy.types.ts";
import type { failingChecks } from "../pull-check-reading.ts";
import type { Check } from "../pull-check-reading.types.ts";
import type { PullNode } from "../pull-snapshot.types.ts";
import type { AuthorPredicate } from "./other-authors.types.ts";

/** What `readPullFeedback` is asked besides the pull request and its snapshots: the account to leave out, the accounts to ignore too, the policy and the review-comment matchers. */
export type FeedbackAsk = { self: string; policy: CodeHostPolicy; alsoIgnore: readonly string[]; reviewComments: readonly ReviewCommentMatcher[] };

/** The checks of a head's rollup as the feedback reads them, and whether the rollup was cut short. */
export type CheckRollup = { checks: Check[]; cut: boolean };

/** The red checks of a head, as `failingChecks` names them. */
export type RedChecks = ReturnType<typeof failingChecks>;

/** What the feedback on one pull request is read from: the query's node, what is asked, and the checks of its head with the ones that failed. */
export type Reading = Readonly<{ pr: PullNode; ask: FeedbackAsk; others: AuthorPredicate; head: string | null; contexts: Check[]; rollupCut: boolean; red: RedChecks; flowRequires: readonly string[] }>;
