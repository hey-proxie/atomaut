import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { QueuePull } from "./merge-queue-types.types.ts";

/** A removal the board reads as a re-arm that came with no round: the pull request, the record it held, its newest removal and the removals for failed checks. */
export type RearmedWithoutRound = { pull: QueuePull; known: QueueHead; newest: QueueRemoval; count: number };
