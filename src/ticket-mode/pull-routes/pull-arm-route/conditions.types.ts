import type { StackMergeFacts } from "../../../plugins/contracts/code-host/merge-queue.types.ts";
import type { PullRecord } from "../../../plugins/contracts/code-host-pull-record.types.ts";
import type { Approval,HandHeld } from "../pull-arm-route.types.ts";

/** What the conditions of an arm are checked against: the pull request's record, the hand hold on it, and why an ask holds it, if either does. */
export type ConditionsInput = Readonly<{ record: PullRecord; byHand: HandHeld | null; asked: string | null }>;

/** The conditions of an arm, when all are met: the stack facts, and how the head is approved. */
export type ConditionsMet = Readonly<{ facts: StackMergeFacts; approval: Approval }>;

/** The conditions of an arm, when one could not be checked or is not met: the status, and the sentence that says why. */
export type ConditionsRefused = Readonly<{ status: number; error: string }>;
