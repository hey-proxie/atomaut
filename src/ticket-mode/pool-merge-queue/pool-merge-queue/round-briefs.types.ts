// @ts-check
import type { QueueFailure, QueueRemoval } from "../../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../../board-view/queue-head.types.ts";
import type { ReadJob } from "../../pr-state-machine/merge-queue-types.types.ts";
import type { Pull } from "../pool-merge-queue.types.ts";

/** What the brief of a removal from the queue is made from: the pull request, why it was removed, the failure read and the history of its rounds. */
export type FailedBriefInput = { pull: Pull; removal: QueueRemoval; failure: QueueFailure | null; read: Readonly<{ own: readonly ReadJob[]; infrastructure: readonly ReadJob[] }>; history: Readonly<{ rearms: number; willRearm: boolean; earlier?: QueueHead }> };
