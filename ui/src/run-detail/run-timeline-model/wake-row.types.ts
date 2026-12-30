import type { TimelineEvent } from "../../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";

/** The wake event of a run's log. */
export type WakeEvent = Extract<TimelineEvent, { kind: "wake" }>;
