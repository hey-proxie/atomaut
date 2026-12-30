import type { HandedBackOutcome } from "../plan-attach.types.ts";
import type { PushCheck } from "../pool-push-check.types.ts";

/** A worker's hand-back on lost push access, with the checkouts whose push the board tests. */
export type LostPushHandBack = Readonly<{ outcome: HandedBackOutcome; checkouts: readonly string[] }>;

/** A lost-push hand-back held while the board tests it, with the run's place name it is held under. */
export type HeldLostPush = Readonly<{ outcome: HandedBackOutcome; checkouts: readonly string[]; name: string }>;

/** A checked push, which is not unchecked: all its pushes worked, or one failed with git's error. */
export type CheckedPush = Exclude<PushCheck, { unchecked: true }>;

/** The end of a checked lost-push hand-back: the outcome, the check and whether the worker was woken. */
export type CheckedPushEnd = Readonly<{ outcome: HandedBackOutcome; checked: CheckedPush; woken: boolean }>;

/** A lost-push hand-back whose pull request is queued for merging or merged, and the pull request's address when the board knows it. */
export type PullSettling = Readonly<{ outcome: HandedBackOutcome; state: "queued" | "merged"; url: string | undefined }>;
