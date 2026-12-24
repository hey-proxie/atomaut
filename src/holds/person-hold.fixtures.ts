/**
 * The timeline of hey-proxie/atomaut#2603 on 2026-12-22 (HEY-305), as GitHub gave it, for the tests of a person's hold.
 *
 * @module
 */
import type { HoldEvent } from "../plugins/contracts/code-host-rows.ts";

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

/** One case of the rule: a timeline at `head`, and who holds the pull request then, or null. `person-hold.ts` and `auto-arm.yml`'s mirror of it are each run against every one. */
export type HoldCase = Readonly<{ name: string; events: readonly HoldEvent[]; head?: string; by: string | null }>;

const QUEUE_REMOVED = by("github-merge-queue", "2026-12-22T23:28:08Z", { __typename: "RemovedFromMergeQueueEvent", reason: "failed_checks" });
const BOARD_DRAFTED = by("atomaut-workers[bot]", "2026-12-22T23:27:56Z", { __typename: "ConvertToDraftEvent" });
const FORCE_PUSHED: HoldEvent = { __typename: "HeadRefForcePushedEvent" };
const HELD = "DanBeckDev";

export const HOLD_CASES: readonly HoldCase[] = [
  { name: "#2603 as the gate read it", events: AT_2328, by: HELD },
  { name: "a draft", events: [push(HEAD), DRAFTED], by: HELD },
  { name: "a manual dequeue", events: [QUEUED, DEQUEUED], by: HELD },
  { name: "a removal by the queue", events: [QUEUED, QUEUE_REMOVED], by: null },
  { name: "the board's own draft, in the bot's spelling", events: [BOARD_DRAFTED], by: null },
  { name: "the board's own ready and queueing do not lift it", events: [...AT_2328, BOARD_READIED, BOARD_QUEUED], by: HELD },
  { name: "a person marks it ready", events: [...AT_2328, PERSON_READIED], by: null },
  { name: "a person queues it", events: [...AT_2328, PERSON_QUEUED], by: null },
  { name: "a push alone", events: [...AT_2328, push(NEW_HEAD)], head: NEW_HEAD, by: HELD },
  { name: "a push, then an approval at the head", events: [...AT_2328, push(NEW_HEAD), review(NEW_HEAD)], head: NEW_HEAD, by: null },
  { name: "a force-push, then requested changes at the head", events: [...AT_2328, FORCE_PUSHED, review(NEW_HEAD, "CHANGES_REQUESTED")], head: NEW_HEAD, by: null },
  { name: "a comment review at the new head", events: [...AT_2328, push(NEW_HEAD), review(NEW_HEAD, "COMMENTED")], head: NEW_HEAD, by: HELD },
  { name: "a late review of the old head", events: [...AT_2328, push(NEW_HEAD), review(HEAD)], head: NEW_HEAD, by: HELD },
  { name: "a review at the head with no push since the hold", events: [...AT_2328, review(HEAD)], by: HELD },
  { name: "a person holds it again after lifting it", events: [...AT_2328, PERSON_READIED, DRAFTED], by: HELD },
  { name: "an actor the code host does not name", events: [{ __typename: "ConvertToDraftEvent", actor: null }], by: "a person the code host does not name" },
];
