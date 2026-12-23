/**
 * The timeline of hey-proxie/atomaut#2603 on 2026-12-22 (HEY-305), as GitHub gave it, for the tests of a person's hold.
 *
 * @module
 */
import type { HoldEvent } from "./plugins/contracts/code-host-rows.ts";

export const HEAD = "1fc514e7b9b5cf0b86d4977abd39695990d0655e";
export const NEW_HEAD = "0".repeat(40);
export const BOARD = ["atomaut-scheduler", "atomaut-workers", "atomaut-managers", "atomaut-reviewer"];

const by = (login: string, createdAt: string, event: HoldEvent): HoldEvent => ({ actor: { login }, createdAt, ...event });
export const push = (oid: string): HoldEvent => ({ __typename: "PullRequestCommit", commit: { oid } });
export const review = (oid: string, state = "APPROVED"): HoldEvent => ({ __typename: "PullRequestReview", state, commit: { oid } });

export const QUEUED = by("atomaut-scheduler", "2026-12-22T23:23:08Z", { __typename: "AddedToMergeQueueEvent" });
export const DRAFTED = by("DanBeckDev", "2026-12-22T23:27:56Z", { __typename: "ConvertToDraftEvent" });
export const DEQUEUED = by("DanBeckDev", "2026-12-22T23:28:08Z", { __typename: "RemovedFromMergeQueueEvent", reason: "manual" });
export const BOARD_READIED = by("atomaut-scheduler", "2026-12-22T23:28:46Z", { __typename: "ReadyForReviewEvent" });
export const BOARD_QUEUED = by("atomaut-scheduler", "2026-12-22T23:28:49Z", { __typename: "AddedToMergeQueueEvent" });
export const PERSON_READIED = by("DanBeckDev", "2026-12-22T23:30:00Z", { __typename: "ReadyForReviewEvent" });
export const PERSON_QUEUED = by("DanBeckDev", "2026-12-22T23:30:00Z", { __typename: "AddedToMergeQueueEvent" });

/** The timeline as it stood when the work gate read it, before it readied the pull request. */
export const AT_2328: readonly HoldEvent[] = [push(HEAD), review(HEAD), QUEUED, DRAFTED, DEQUEUED];
