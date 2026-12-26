// @ts-check

import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { CodeHostWrap } from "./pool-restack-order.types.ts";

/** The options of the stack-merge test world: the run the code host reads, and how the code host is wrapped. */
export type StackMergeWorldOver = { run?: (urls: readonly string[]) => Entry; codeHost?: CodeHostWrap };

/** A store's setter as a test calls it on a queue. */
export type QueueSet = (queue: Queue) => void;
