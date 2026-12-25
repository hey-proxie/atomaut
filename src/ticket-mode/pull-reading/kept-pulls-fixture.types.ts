import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";

/** The options `nextStepQueued` takes: the time, and the fields set on the queued entry. */
export type NextStepQueuedOptions = { now: number; more?: Partial<Entry> };

/** The options `finishedWith` takes: the time the run ends, and the queue it is added to. */
export type FinishedWithOptions = { at: number; queue?: Queue };
