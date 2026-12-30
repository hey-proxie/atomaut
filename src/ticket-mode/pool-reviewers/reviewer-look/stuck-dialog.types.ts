// @ts-check
import type { ReviewerRef } from "../../../plugins/contracts/reviewer.types.ts";
import type { PullRead } from "../../board-view/pull-reviews/pull-review-state.types.ts";
import type { PoolContext } from "../../pool/pool-context.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";

/** A dialog a reviewer is stopped on (A11-496): its first line, and whether one fresh reviewer may be tried in its place. */
export type StuckDialog = Readonly<{ first: string; restart: boolean }>;

/** Whether a reviewer is reviewing, and whether a review is posted. */
export type ReviewingAndPosted = Readonly<{ reviewing: boolean; posted: boolean }>;

/** A pull request whose reviewer dialog is read again, with the dialog it was read with before. */
export type UnreadDialogRequest = Readonly<{ ctx: PoolContext; url: string; ref: ReviewerRef; before: PullRead | undefined; why: string }>;

/** A fresh reviewer that is started once, when the one it replaces is stuck on a dialog and is owed. */
export type FreshReviewerRequest = Readonly<{ url: string; state: ReviewState; stuck: StuckDialog; owed: boolean }>;
