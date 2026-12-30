import type { ReviewCommentMatcher } from "../../../src/plugins/contracts/review-comments.types.ts";
import type { CodeHostPolicy } from "../../../src/plugins/manifest/code-host-policy.types.ts";
import type { PullNode, PullSnapshots, RepositoryFlow } from "./pull-snapshot.types.ts";

/** What `readPullFeedback` is asked besides the address and the account: the snapshots it is answered from, the policy, and the accounts and matchers it takes. */
export type PullFeedbackAsk = { snapshots: PullSnapshots; policy: CodeHostPolicy; alsoIgnore?: readonly string[]; reviewComments?: readonly ReviewCommentMatcher[] };

/** What `flowRequiresOf` is asked: the snapshots, the repository, the pull request's node and the repository's flow. */
export type FlowRequiresReading = { snapshots: PullSnapshots; repository: string; pr: PullNode; flow: RepositoryFlow };

/** What the local read of the feedback test is asked besides the address and the account: the snapshots, and the other logins to ignore. */
export type WrapperAsk = { snapshots: PullSnapshots; alsoIgnore?: readonly string[] };

/** The auto-merge request of a pull request as a test gives it: when it was enabled. */
export type AutoMergeSpec = { enabledAt: string };

/** A check run of a test: the minute it completed, and whether the base requires it. */
export type RunSpec = { minute: number; isRequired?: boolean };

/** A check run of a test whose job page is named: the minute it completed, and the address of the page. */
export type LinkedRunSpec = { minute: number; detailsUrl: string | null };

/** Whether a check run of a test is one the base requires. */
export type RequiredSpec = { isRequired: boolean };

/** The pagination of a page of changed files of a test. */
export type PaginationSpec = { hasNextPage: boolean; endCursor: string | null };

/** The pages of changed files a test holds: the first as the pull request carries it, and the second as it is answered. */
export type PagesSpec = { first: unknown; second?: unknown };

/** A review's commit, and the login of its author when it is not the reviewer of the tests. */
export type ReviewSpec = { oid: string; login?: string };

/** The flags of a repository in a test: whether it is private, and where its merge bot is. */
export type RepositoryFlags = { isPrivate?: boolean; bot?: unknown; headBot?: unknown };

/** Whether the rollup of a test has more pages than the one read. */
export type RollupPageSpec = { hasNextPage?: boolean };

/** An author as GraphQL answers in a test: a login and the kind of account it is. */
export type AuthorSpec = { login: string; __typename: string };

/** A check run of a test that may carry a name: the minute it completed, and whether the base requires it. */
export type NamedRunSpec = RunSpec & { name?: string };
