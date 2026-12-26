/** A node of GitHub's answer about a pull request's replies (a review, a comment or a thread comment), as it arrives: each field unchecked. */
export type ReplyNode = { author?: { login?: string; __typename?: string } | null; body?: unknown; url?: unknown; createdAt?: string; submittedAt?: string; state?: string };

/** A review thread of a pull request as GitHub answers it: the comments it holds. */
export type ReviewThreadNode = { comments?: { nodes?: ReplyNode[] } };

/** The body of a test's comment node, with any other fields it carries. */
export type ReplyNodeOptions = { body: string; extra?: Record<string, unknown> };
