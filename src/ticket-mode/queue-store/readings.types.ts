// @ts-check
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** Whether a change from `before` to `after` in one field may wait to be saved. */
export type MayWait = (before: Queue, after: Queue) => boolean;
