import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";

/** What the chairman's watch and answers read beyond the world's rows and pull requests. */
export type FakeMessaging = {
  /** The REST documents by exact path, query string included (`repos/o/n/issues/7/comments?per_page=100&page=2`): what `restGetAsync` answers for a path, FIRST, before the world's own rows, pull requests, runs and releases. A value that is an `Error` is THROWN for that path alone (the world's `failures` refuse the whole operation). */
  rest: Map<string, unknown>;
  /** The workflow runs by id, as `repos/o/n/actions/runs/<id>` reads them: a run still going has a null conclusion. A run the world holds none of is a 404. */
  runs: Map<number, { status: string; conclusion: string | null }>;
  /** The newest PUBLISHED release of a repository (`owner/name`) by its tag, as `repos/o/n/releases/latest` reads it. A repository with none is a 404. */
  latestReleases: Map<string, string>;
  /** The review decision of a pull request by number (`""` where the base requires none), as `pullReviewDecisionAsync` reads it. */
  reviewDecisions: Map<number, string | null>;
  /** The association GitHub gives the commenter of a comment an operation posts. */
  commenterAssociation: string;
};

/** The operations of the chairman's watch and answers over the world. */
export type MessagingOperations = Pick<CodeHostRows, "readRowAsync" | "commentOnRowAsync" | "removeLabelAsync" | "addLabelAsync" | "issueCommentsAsync" | "openPullChecksAsync" | "restGetAsync" | "pullReviewDecisionAsync">;
