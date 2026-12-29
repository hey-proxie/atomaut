/** A node of GitHub's answer about a pull request's replies (a review, a comment or a thread comment), as it arrives: each field unchecked. */
export type ReplyNode = { body?: unknown; url?: unknown; createdAt?: string; state?: string } & Partial<{ author: { login?: string; __typename?: string } | null; submittedAt: string | null }>;

/** The body of a test's comment node, with any other fields it carries. */
export type ReplyNodeOptions = { body: string; extra?: Record<string, unknown> };
