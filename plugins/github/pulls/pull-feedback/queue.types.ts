import type { PullQueue } from "../../../../src/plugins/contracts/code-host.ts";

/** The queue's part of the feedback, left out when the host did not say. */
export type QueueFeedback = { queue?: PullQueue };
