import type { TimelineEvent } from "../../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";

/** The started event of a run's log. */
export type StartedEvent = Extract<TimelineEvent, { kind: "started" }>;

/** The finished event of a run's log. */
export type FinishedEvent = Extract<TimelineEvent, { kind: "finished" }>;

/** The requeued event of a run's log. */
export type RequeuedEvent = Extract<TimelineEvent, { kind: "requeued" }>;
