/** A conversation comment of a pull request as the read is handed it: when it was made and last edited, its text, its link and its author. */
export type FeedbackComment = { createdAt: string; lastEditedAt?: string | null; body: string; url?: string; author: { login: string } };

/** A force-push to the head of a pull request: the minute it happened and the commit it pushed. */
export type ForcePush = { minute: number; oid: string };

/** How a test's comment is written: its body, its author's login, and the minute it was last edited, if it was. */
export type CommentOptions = { body?: string; login?: string; lastEdited?: number | null };

/** The parts of a test's pull request that are not its defaults: its conversation comments, the commit its commits connection names, and its force-pushes. */
export type PullWithOptions = { comments?: FeedbackComment[]; commitOid?: string; forcePushes?: ForcePush[] };
