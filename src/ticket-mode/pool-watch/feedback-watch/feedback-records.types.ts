import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import type { CheckAnswer } from "../../pool-checks/pool-checks.types.ts";
import type { QueueAnswer } from "../../pool-merge-queue/pool-merge-queue.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** The checks and the queue answers a pass made without a round. */
export type RecordWithoutRoundInput = { checks: CheckAnswer; removals: QueueAnswer };

/** The checks and the optional queue answers a pass made, kept on the run. */
export type KeepPassInput = { checks: CheckAnswer; removals?: QueueAnswer };

/** The run and the pull request whose head the board follows. */
export type FollowUpdateInput = { entry: Entry; url: string; read: PullFeedback };

/** What a watch read of a pull request whose head it read. */
export type HeadRead = PullFeedback & Readonly<{ head: string }>;

/** Something with the URL of a pull request. */
export type HasUrl = { url: string };
