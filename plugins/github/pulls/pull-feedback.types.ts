import type { failingChecks } from "./pull-check-reading.ts";
import type { Check } from "./pull-check-reading.types.ts";
import type { CodeHostPolicy } from "../../../src/plugins/manifest.types.ts";
import type { PullFeedback, PullQueue, ReviewDecision } from "../../../src/plugins/contracts/code-host.ts";
import type { ReviewCommentMatcher } from "../../../src/plugins/contracts/review-comments.types.ts";
import type { Authored } from "../account-match.types.ts";
import type { PullSnapshots, RepositoryFlow } from "./pull-snapshot.types.ts";

/** The author of a review or comment as GitHub gives it, or null for a deleted account. */
export type Login = NonNullable<Authored["author"]> | null;

/** What `readPullFeedback` is asked besides the address and the account: the snapshots it is answered from, the policy, and the accounts and matchers it takes. */
export type PullFeedbackAsk = { snapshots: PullSnapshots; policy: CodeHostPolicy; alsoIgnore?: readonly string[]; reviewComments?: readonly ReviewCommentMatcher[] };

/** What `readPullFeedback` is asked besides the pull request and its snapshots: the account to leave out, the accounts to ignore too, the policy and the review-comment matchers. */
export type FeedbackAsk = { self: string; policy: CodeHostPolicy; alsoIgnore: readonly string[]; reviewComments: readonly ReviewCommentMatcher[] };

/** A page of changed files as GitHub gives it: its paths, and whether another page follows. Any other shape is not a page. */
export type FilesPage = { nodes: { path: string }[]; pageInfo: { hasNextPage: boolean; endCursor?: unknown } };

/** The changed files of a pull request: the paths read, and whether every page was read. */
export type ChangedFiles = { paths: string[]; complete: boolean };

/** What `flowRequiresOf` is asked: the snapshots, the repository, the pull request's node and the repository's flow. */
export type FlowRequiresReading = { snapshots: PullSnapshots; repository: string; pr: Record<string, any>; flow: RepositoryFlow };

/** Whether an author's review or comment is one that counts. */
export type AuthorPredicate = (author: Login) => boolean;

/** A review as the pull request's query answers it, with the fields the feedback reads. */
export type Review = { state: string; submittedAt?: string; author: Login; commit: { oid?: string } | null };

/** A review as the feedback items read it: its state, when it was submitted, and its author. */
export type ReviewNode = { state: string; submittedAt: string; author: Login };

/** A conversation comment or review comment as the feedback items read it: when it was posted and its author. */
export type CommentNode = { createdAt: string; author: Login };

/** A review thread as the query answers it: its comments, unread past the first page. */
export type ReviewThreadNode = { comments?: { nodes?: unknown[] } };

/** A timeline item as the snapshot query asks for it: only a force-push carries the commit it left the branch at. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub gives null for a commit it no longer has, and only a force-push selects the field
export type ForcePush = { __typename?: string; createdAt?: string; afterCommit?: { oid?: string } | null } | null;

/** A conversation comment as the query answers it, with the fields the review comment reads. */
export type Comment = { createdAt?: string; lastEditedAt: string | null; body?: string; url?: string; author: Login };

/** The queue's part of the feedback, left out when the host did not say. */
export type QueueFeedback = { queue?: PullQueue };

/** The checks of a head's rollup as the feedback reads them, and whether the rollup was cut short. */
export type CheckRollup = { checks: Check[]; cut: boolean };

/** The red checks of a head, as `failingChecks` names them. */
export type RedChecks = ReturnType<typeof failingChecks>;

/** An item of the feedback: when it was posted, and who posted it. */
export type FeedbackItem = { at: number | null; author: string };

/** The review decision part of the feedback, present only when the host said what it is. */
export type ReviewDecisionFeedback = { reviewDecision?: ReviewDecision };

/** The review comment part of the feedback, present only when a matcher was asked for. */
export type CommentReviewFeedback = Pick<PullFeedback, "commentReviewAtHead">;

/** What the feedback on one pull request is read from: the query's node, what is asked, and the checks of its head with the ones that failed. */
export type Reading = Readonly<{ pr: Record<string, any>; ask: FeedbackAsk; others: AuthorPredicate; head: string | null; contexts: Check[]; rollupCut: boolean; red: RedChecks; flowRequires: readonly string[] }>;

/** The feedback of one pull request as `feedbackOf` gives it, before its files are added. */
export type FeedbackWithoutFiles = Omit<PullFeedback, "files" | "filesComplete">;

/** What the local read of the feedback test is asked besides the address and the account: the snapshots, and the other logins to ignore. */
export type WrapperAsk = { snapshots: PullSnapshots; alsoIgnore?: readonly string[] };

/** The auto-merge request of a pull request as a test gives it: when it was enabled, or none. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- pull-feedback.test.ts passes null (auto-merge off) and undefined (not said), which pull-feedback.ts tells apart for armed
export type AutoMergeSpec = { enabledAt: string } | null | undefined;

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
