import type { ReviewTrust } from "../../../review/review-trust.ts";
import type { ReviewRefusal } from "../review-tree/review-checkout.types.ts";

/** A reviewer's start order: its session, its cause and key, and whether its pull request is inside the org. */
export type ReviewerStartOrder = { session: string; cause?: string; causeKey?: string; trust?: ReviewTrust; };

/** The session and cause of an order, when it has a cause. */
export type SessionCauseOrder = { session: string; cause?: string; };

/** A reviewer instance's order: its session, and its cause and key when it carries them. */
export type ReviewerInstanceOrder = { session: string; cause?: string; causeKey?: string; };

/** A workspace's agent, by its label, with its herdr status when one is known. */
export type LabelledWorkspaceAgent = { label: string; status?: string; };

/** The status of a workspace's agent, which is absent when none is detected. */
export type AgentStatusHolder = { status?: string; };

/** What a reviewer registry records about a reviewer that was started and has not ended. */
export type StartedReviewer = { spawnedAt: number; };

/** A reviewer's start: the session to start, or the refusal. */
export type ReviewerStartAnswer = ReviewRefusal | { session: string; };
