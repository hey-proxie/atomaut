import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { AfterHold, QueuePull } from "./merge-queue-types.types.ts";

/** A removal the board reads as a re-arm that came with no round: the pull request, the record it held, its newest removal and the removals for failed checks. */
export type RearmedWithoutRound = { pull: QueuePull; known: QueueHead; newest: QueueRemoval; count: number };

/** The answer to a removal that starts no round of its own: the pull request, the removal, its count and the retry it was given, if any. */
export type OtherAnswer = { pull: QueuePull; removal: QueueRemoval; count: number; retried?: Pick<QueueHead, "retried"> };

/** The hold from the arm bot: the pull request, the record it holds, the removals for failed checks and what follows the hold. */
export type HoldStepOptions = { pull: QueuePull; record: QueueHead; count: number; followUp: AfterHold };
