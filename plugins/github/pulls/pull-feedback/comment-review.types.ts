import type { PullFeedback } from "../../../../src/plugins/contracts/code-host.ts";

/** A timeline item as the snapshot query asks for it: only a force-push carries the commit it left the branch at. */
export type ForcePush = { __typename?: string; createdAt?: string; afterCommit?: { oid?: string } };

/** The review comment part of the feedback, present only when a matcher was asked for. */
export type CommentReviewFeedback = Pick<PullFeedback, "commentReviewAtHead">;
