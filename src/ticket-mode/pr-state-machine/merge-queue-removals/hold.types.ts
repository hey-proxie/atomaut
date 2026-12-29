// @ts-check
import type { QueueRemoval } from "../../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../../board-view/queue-head.types.ts";
import type { AfterHold, QueuePull } from "../merge-queue-types.types.ts";

/** The answer to a removal that starts no round of its own: the pull request, the removal, its count and the retry it was given, if any. */
export type OtherAnswer = { pull: QueuePull; removal: QueueRemoval; count: number; retried?: Pick<QueueHead, "retried"> };

/** The hold from the arm bot: the pull request, the record it holds, the removals for failed checks and what follows the hold. */
export type HoldStepOptions = { pull: QueuePull; record: QueueHead; count: number; followUp: AfterHold };
