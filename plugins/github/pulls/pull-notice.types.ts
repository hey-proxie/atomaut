/** The one notice of an account on a pull request: the marker it opens with, and what it reads. */
export type PullNotice = Readonly<{ marker: string; body: string }>;

/** A conversation comment: `id` is its node id, and `viewerDidAuthor` says whether the asking account wrote it. */
export type PullComment = Readonly<{ id: string; body: string; viewerDidAuthor: boolean }>;

/** The conversation comments of a pull request, as `gh pr view --json comments` answers them. */
export type PullComments = Readonly<{ comments: readonly PullComment[] }>;
