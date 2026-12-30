import type { RunEvent } from "../../queue/run-log.ts";

/** An event of a run's timeline: one the board recorded, or, marked `rebuilt`, one its entry's times rebuild. */
export type TimelineEvent = RunEvent & Readonly<{ rebuilt?: true }>;
